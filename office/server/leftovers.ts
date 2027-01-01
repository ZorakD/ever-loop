import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { METADATA_KEYS, type Role } from "../../src/anthropic/resources.ts";
import { isActive } from "../../src/anthropic/sessions.ts";
import type { SessionSpend } from "../../src/budget/ledger.ts";
import { listProjects, loadProject } from "../../src/config/load.ts";
import type { Paths } from "../../src/paths.ts";
import { readAllStates, readState, writeState, type ProjectState } from "../../src/state.ts";
import type { AccountAgentInfo, AccountTeamGroup, AccountTeamInfo, AccountTeamsView } from "./types.ts";

/**
 * Lists all EverLoop-managed agents registered in the owner's Anthropic account,
 * separating active studio teams (`inUse`) from old leftover copies (`leftOver`)
 * or agents created from another installation (`elsewhere`).
 *
 * Resting agents cost $0 on Anthropic, and active or scheduled teams are never
 * archived.
 */

const ROLE_ORDER: Record<string, number> = {
  manager: 0,
  researcher: 1,
  designer: 2,
  tester: 3,
  developer: 4,
};

const ROLE_LABELS_ES: Record<string, string> = {
  manager: "Showrunner",
  researcher: "Investigador",
  designer: "Guionista",
  tester: "Director Creativo",
  developer: "Desarrollador",
};

function idsInState(s: ProjectState): string[] {
  const out: string[] = [];
  if (s.agent_id) out.push(s.agent_id);
  for (const entry of Object.values(s.team ?? {})) {
    if (entry?.id) out.push(entry.id);
  }
  return out;
}

function prettyTopic(slug: string): string {
  if (!slug) return "Sin canal";
  if (slug === "oiga-esto") return "Oiga esto";
  if (slug === "zorak-d") return "ZorakD";
  return slug.charAt(0).toUpperCase() + slug.slice(1).replaceAll("-", " ");
}

export async function readAccountTeams(
  client: Anthropic,
  paths: Paths,
  sessions: SessionSpend[],
): Promise<AccountTeamsView> {
  const projects = new Set(listProjects(paths));
  const known = new Map<string, { group: AccountTeamGroup; title: string; topic: string }>();

  for (const { topic, state } of readAllStates(paths)) {
    let title = prettyTopic(topic);
    let group: AccountTeamGroup = "leftOver";
    if (projects.has(topic)) {
      group = "inUse";
      try {
        title = loadProject(paths, topic).config.title;
      } catch {
        // Keep fallback title if YAML has an issue, still protect as inUse.
      }
    }
    for (const id of idsInState(state)) {
      if (!known.has(id)) known.set(id, { group, title, topic });
    }
  }

  const grouped = new Map<string, { group: AccountTeamGroup; team: AccountTeamInfo }>();
  for await (const a of client.beta.agents.list()) {
    if (a.metadata?.[METADATA_KEYS.managedBy] !== "everloop") continue;
    // Skip already-archived agents if returned by list
    if ((a as { archived_at?: string | null }).archived_at) continue;
    const role = (a.metadata?.[METADATA_KEYS.role] ?? "manager") as Role;
    const topicMeta = a.metadata?.[METADATA_KEYS.topic] ?? "";
    const hit = known.get(a.id) ?? {
      group: (projects.has(topicMeta) ? "leftOver" : "elsewhere") as AccountTeamGroup,
      title: prettyTopic(topicMeta),
      topic: topicMeta || "externo",
    };
    const key = `${hit.group}:${hit.topic}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        group: hit.group,
        team: {
          topic: hit.topic,
          title: hit.title,
          agents: [],
          busy: null,
        },
      };
      grouped.set(key, entry);
    }
    const agentInfo: AccountAgentInfo = {
      id: a.id,
      role,
      label: ROLE_LABELS_ES[role] ?? role,
    };
    entry.team.agents.push(agentInfo);
  }

  const workingTopics = new Set(
    sessions
      .filter(isActive)
      .map((s) => s.topic)
      .filter((t): t is string => Boolean(t)),
  );
  const scheduledIds = new Set<string>();
  if ([...grouped.values()].some((g) => g.group !== "inUse")) {
    try {
      for await (const d of client.beta.deployments.list()) {
        if (d.agent?.id) scheduledIds.add(d.agent.id);
      }
    } catch {
      // Deployments list optional in fake/offline tests.
    }
  }

  const out: AccountTeamsView = { inUse: [], leftOver: [], elsewhere: [] };
  for (const { group, team } of grouped.values()) {
    team.agents.sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9));
    if (group !== "inUse") {
      if (workingTopics.has(team.topic)) team.busy = "Trabajando ahora";
      else if (team.agents.some((a) => scheduledIds.has(a.id))) team.busy = "Con horario automático activo";
    }
    out[group].push(team);
  }
  for (const list of [out.inUse, out.leftOver, out.elsewhere]) {
    list.sort((a, b) => a.title.localeCompare(b.title));
  }
  return out;
}

export async function archiveUnusedTeams(
  client: Anthropic,
  paths: Paths,
  group: "leftOver" | "elsewhere",
  sessions: SessionSpend[],
): Promise<number> {
  const view = await readAccountTeams(client, paths, sessions);
  const targets = view[group].filter((t) => !t.busy);
  const archived = new Set<string>();

  try {
    for (const team of targets) {
      for (const agent of team.agents) {
        try {
          await client.beta.agents.archive(agent.id);
        } catch (e) {
          if (!(e instanceof NotFoundError)) throw e;
        }
        archived.add(agent.id);
      }
    }
  } finally {
    if (archived.size > 0) {
      cleanArchivedFromStates(paths, archived);
    }
  }
  return archived.size;
}

function cleanArchivedFromStates(paths: Paths, gone: ReadonlySet<string>): void {
  for (const { topic } of readAllStates(paths)) {
    const s = readState(paths, topic);
    const ids = idsInState(s);
    if (!ids.some((id) => gone.has(id))) continue;
    const nextTeam = Object.fromEntries(
      Object.entries(s.team ?? {}).filter(([, entry]) => !entry?.id || !gone.has(entry.id)),
    );
    const managerGone = Boolean(s.agent_id && gone.has(s.agent_id));
    writeState(paths, topic, {
      ...s,
      team: nextTeam,
      ...(managerGone ? { agent_id: undefined, agent_version: undefined } : {}),
    });
  }
}

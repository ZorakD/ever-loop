import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import { READY_SKILLS } from "../config/schema.ts";
import type { Paths } from "../paths.ts";
import { isReadySkill, readSkill } from "../skills.ts";
import { readSkillUploads, readState, type SkillUploads } from "../state.ts";
import { attachmentOf, contentHash } from "./attachment.ts";
import { EFFORT_NOTES, modelTitle } from "./pricing.ts";
import { renderAgentPrompt, skillRefs } from "./provision.ts";
import { agentName, buildAgentParams, memberSettings, rolesOf, skillsOf, type Role } from "./resources.ts";

/**
 * What the owner changed after a session began. A session keeps the team it
 * was created with: the platform cannot replace a live session's skills, models,
 * instructions or subagents. So whoever continues a session is told in Spanish
 * what will not apply if they continue it instead of starting a new session.
 */
export interface Change {
  /** Whom it is about, or null for the whole team. */
  who: string | null;
  what: string;
}

const ROLE_LABEL_ES: Record<Role, string> = {
  manager: "Showrunner",
  researcher: "Investigador",
  designer: "Guionista",
  developer: "Desarrollador",
  tester: "Director Creativo",
};

type Was = Pick<Anthropic.Beta.Sessions.BetaManagedAgentsSessionAgent, "description" | "mcp_servers" | "model" | "name" | "skills" | "system" | "tools">;

function roleFromAgentName(name: string, topic: string): Role | null {
  const prefix = `everloop-${topic}-`;
  const raw = name.startsWith(prefix) ? name.slice(prefix.length) : name;
  return raw === "manager" || raw === "researcher" || raw === "designer" || raw === "developer" || raw === "tester" ? raw : null;
}

export async function changesSince(client: Anthropic, paths: Paths, project: LoadedProject, sessionId: string): Promise<Change[]> {
  const s = await client.beta.sessions.retrieve(sessionId);
  if (!("system" in s.agent) || !s.agent.system) return [];
  const c = project.config;
  const { team, harness } = readState(paths, c.name);
  const uploads = readSkillUploads(paths);
  const refs = skillRefs(paths, c, uploads);
  const multi = s.agent.multiagent;
  const called = multi && "subagents" in multi && multi.subagents.type === "enabled" ? multi.subagents.predefined_agents : [];
  const before = new Map<Role, Was>([["manager", s.agent]]);
  for (const a of called) {
    const r = roleFromAgentName(a.name, c.name);
    if (r) before.set(r, a);
  }

  const people: Change[] = [];
  const rulesChanged = new Set<Role>();
  let promptChanged = false;
  const attached = attachmentOf(paths, project);
  const files = attached !== null && (!harness || harness.sha256 !== contentHash(attached) || harness.uploaded_at > s.created_at);

  const activeRoles = rolesOf(c);
  for (const role of activeRoles) {
    const who = ROLE_LABEL_ES[role];
    const was = before.get(role);
    if (!was) {
      people.push({ who, what: "nuevo en el equipo" });
      continue;
    }
    const is = buildAgentParams(c, role, renderAgentPrompt(paths, project, role), team, skillsOf(c, role).map((x) => refs.get(x)!));
    const can = abilities(was.tools, is.tools ?? []);
    const list = [
      ...skillsDiff(paths, uploads, was.skills ?? [], skillsOf(c, role), new Map([...refs].map(([x, ref]) => [x, "version" in ref ? (ref.version ?? null) : null]))),
      ...modelDiff(was.model, is.model as { id: string; effort?: unknown }),
      ...(role === "manager" ? [] : countDiff(s.agent.system, agentName(c, role), memberSettings(c, role).count)),
      ...can,
    ];
    if (list.length) people.push({ who, what: list.join("; ") });

    if ((was.system ?? "").trim() !== (is.system ?? "").trim()) {
      const [oldRules, nowRules] = [extractRulesSection(was.system ?? ""), extractRulesSection(is.system ?? "")];
      if (oldRules !== nowRules) rulesChanged.add(role);
      else promptChanged = true;
    }
  }

  for (const role of before.keys()) {
    if (!activeRoles.includes(role)) {
      people.push({ who: ROLE_LABEL_ES[role], what: "ya no está activo en el equipo, pero sigue en esta sesión" });
    }
  }

  const all: Array<string | false> = [
    ...[...rulesChanged].map((r) => `Tus reglas fijas para ${ROLE_LABEL_ES[r]}`),
    files && (attached.kind === "files" ? "Archivos que agregaste para el equipo" : "Archivos base del canal actualizados"),
    promptChanged && "Instrucciones o configuración del canal actualizadas",
  ];
  return [...people, ...all.filter((x): x is string => x !== false).map((what) => ({ who: null, what }))];
}

export const changeText = (c: Change): string => (c.who ? `${c.who}: ${c.what}` : c.what);

function skillsDiff(paths: Paths, uploads: SkillUploads, was: Was["skills"], is: string[], versions: Map<string, string | null>): string[] {
  const idOf = new Map(Object.entries(uploads).map(([id, u]) => [u.skill_id, id]));
  const had = new Map(was.map((s) => [idOf.get(s.skill_id) ?? s.skill_id, "version" in s ? s.version : null]));
  const title = (id: string) => (isReadySkill(id) ? id : readSkill(paths, id)?.title ?? id);
  void READY_SKILLS;
  const say = (ids: string[], what: string) => (ids.length ? [`${ids.length === 1 ? "1 skill" : `${ids.length} skills`} ${what} (${ids.map(title).join(", ")})`] : []);
  return [
    ...say(is.filter((id) => !had.has(id)), "activado"),
    ...say([...had.keys()].filter((id) => !is.includes(id)), "desactivado"),
    ...say(is.filter((id) => !isReadySkill(id) && had.has(id) && had.get(id) !== versions.get(id)), "actualizado"),
  ];
}

function modelDiff(was: Was["model"], is: { id: string; effort?: unknown }): string[] {
  const old = typeof was.effort === "string" ? was.effort : was.effort?.type;
  const level = (effort: string) => (EFFORT_NOTES[effort]?.title ?? effort).toLowerCase();
  return [
    ...(was.id === is.id ? [] : [`${modelTitle(is.id)} en lugar de ${modelTitle(was.id)}`]),
    ...(old && is.effort && old !== is.effort ? [`esfuerzo ${level(String(is.effort))} en lugar de ${level(old)}`] : []),
  ];
}

function countDiff(system: string, agent: string, is: number): string[] {
  const was = Number(system.split(`| \`${agent}\` | `)[1]?.split(" ")[0]);
  return was > 0 && was !== is ? [`${is} en simultáneo en lugar de ${was}`] : [];
}

const ABILITIES = [
  ["bash", "ejecutar comandos"],
  ["web_search", "buscar en la web"],
  ["write", "escribir archivos"],
] as const;

function abilities(was: Was["tools"], is: NonNullable<Anthropic.Beta.Agents.AgentCreateParams["tools"]>): string[] {
  const enabled = (tools: ReadonlyArray<Was["tools"][number] | (typeof is)[number]>) =>
    new Set(tools.flatMap((t) => (t.type === "agent_toolset_20260401" ? (t.configs ?? []).filter((x) => x.enabled).map((x) => x.name as string) : [])));
  const [old, now] = [enabled(was), enabled(is)];
  return ABILITIES.filter(([tool]) => old.has(tool) !== now.has(tool)).map(([tool, what]) => (now.has(tool) ? `ahora puede ${what}` : `ya no puede ${what}`));
}

function extractRulesSection(system: string): string {
  const idx = system.indexOf("\n# The owner's rules");
  return idx >= 0 ? system.slice(idx).trim() : "";
}

import { existsSync } from "node:fs";
import { join } from "node:path";
import { changesSince } from "../../src/anthropic/changes.ts";
import { planSchedule } from "../../src/anthropic/deployments.ts";
import { codePlace, filesDir } from "../../src/builds.ts";
import { resultsToken } from "../../src/cli/commands.ts";
import { clean } from "../../src/cli/live/text.ts";
import { listBuilds, listTopics, loadProject } from "../../src/config/load.ts";
import { loadLedger } from "../../src/experiments/ledger.ts";
import { LocalMemoryBackend, type MemoryBackend } from "../../src/memory/backend.ts";
import { layoutFor, PLAN_PATH } from "../../src/memory/layout.ts";
import { isActive } from "../../src/anthropic/sessions.ts";
import { ROLES, rolesOf, type Role } from "../../src/anthropic/resources.ts";
import { listRules, ROLE_PLURAL } from "../../src/rules.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, EXPLORATION_TOPIC, FEEDBACK_PATH, IDEAS_PATH, orderIdeas, parseIdeas, parseMarks, readDirection } from "../../src/topics.ts";
import { mobileAppUrl, mobileInboxUrl, readCreatorBible, readCuration, readStudio, syncDeliverablesFromMemory, syncMobileInbox } from "./content.ts";
import { readEnvSettings } from "./env.ts";
import { listStudioFloors } from "./floors.ts";
import { isGCalReady, readGCalStatus, syncGoogleCalendar } from "./gcal.ts";
import { readAccountTeams } from "./leftovers.ts";
import { readRemoteAuthStatus } from "./remoteAuth.ts";
import { readCoverSketch } from "./sketch.ts";
import { readTeamConfig } from "./team.ts";
import { readYouTubeStatus } from "./youtube.ts";
import type { Office } from "./office.ts";
import type { BuildInfo, BuildRow, IdeaRow, Page } from "./types.ts";

let lastAutoSync = 0;
let lastAutoGCalSync = 0;

  // Read-only list endpoints below; studio also performs a quiet throttled mobile inbox check when a GitHub token exists.

type Query = URLSearchParams;

function need(q: Query, key: string): string {
  const value = q.get(key);
  if (!value) throw new Error(`falta el parámetro ${key}`);
  return value;
}

/** What a command prints, as a page. The browser names a page, never a command. */
const output = (title: string, argv: (o: Office, q: Query) => string[], kind: Page["kind"] = "text") => async (o: Office, q: Query): Promise<Page> => ({ title, kind, text: await o.run(argv(o, q)) });

const project = (o: Office) => {
  if (!o.project) throw new Error("todavía no hay ningún canal; crea uno primero");
  return o.project.config.name;
};

function readableMemory(o: Office, topic: string): MemoryBackend {
  if (readState(o.paths, topic).memory_store_id) return o.memory(topic);
  const seedDir = join(loadProject(o.paths, topic).dir, "memory-seed");
  if (existsSync(seedDir)) return new LocalMemoryBackend(seedDir);
  return o.memory(topic);
}

const PAGES: Record<string, (o: Office, q: Query) => Promise<Page>> = {
  brief: async (o, q) => ({ title: "Brief", kind: "markdown", text: o.say(clean(await o.brief(q.get("session") ?? undefined))) }),
  note: async (o, q) => {
    const path = need(q, "path");
    const text = await readableMemory(o, need(q, "topic")).read(path);
    if (text === null) throw new Error(`No se encontró ${path}`);
    return { title: path.slice(1), kind: path.endsWith(".md") ? "markdown" : "text", text: clean(text) };
  },
  direction: async (o, q) => ({ title: "Dirección editorial", kind: "markdown", text: readDirection(loadProject(o.paths, need(q, "topic")).dir) }),
  report: output("Reporte del canal", (_o, q) => ["report", need(q, "topic")], "markdown"),
  experiment: output("Experimento", (_o, q) => ["results", need(q, "topic"), need(q, "id")]),
  audit: output("Auditoría de registros", (_o, q) => ["experiments", need(q, "topic"), "--audit"]),
  costs: output("Gastos por jornada", (o) => ["costs", project(o)]),
  doctor: async (o) => {
    const raw = await o.run(["doctor", ...(o.project ? [project(o)] : [])]);
    const text = raw
      .replace(/^EverLoop doctor$/m, "Chequeo del sistema EverLoop")
      .replace(/\(needs >= (\d+) for native TypeScript\)/g, "(requiere >= $1)")
      .replace(/tar available \(harness packaging\)/g, "tar disponible")
      .replace(/Anthropic API reachable \(credentials: ([^)]+)\)/g, "API de Anthropic conectada ($1)")
      .replace(/Vercel: the key for previews works/g, "Vercel: token conectado y funcionando")
      .replace(/^Topic (.+)$/gm, "Canal $1")
      .replace(/configuration valid/g, "configuración válida")
      .replace(/unrestricted networking gives the sandbox full egress; prefer limited with an allowed_hosts list/g, "red abierta para que el Investigador pueda consultar cualquier fuente web")
      .replace(/schedule disabled: "([^"]+)" \(([^)]+)\), worst case (\d+) sessions\/day = ([^,]+), (.+)/g, 'jornadas automáticas apagadas ("$1", $2) — solo corre cuando tú lo pides')
      .replace(/team not created yet \(choose "Team and settings › Set up or update the team"\)/g, 'equipo aún no subido a Anthropic (gratis: ve a "Equipo y ajustes › Crear o actualizar el equipo" o inicia una jornada)')
      .replace(/results repository: ([^\s]+) is reachable \(write access is only proven by the first push\)/g, "repositorio de resultados conectado: $1");
    return { title: "Verificar que todo funcione", kind: "text", text };
  },
  schedule: output("Plan de jornadas automáticas", (_o, q) => ["schedule", need(q, "topic")]),
  status: output("Resumen de equipo y jornadas", (o) => ["status", project(o)]),
  "update-plan": output("Qué cambiaría una actualización", (o) => ["provision", project(o), "--dry-run"]),
  instructions: output("Instrucciones", (o, q) => {
    const role = need(q, "role");
    if (!rolesOf(o.project!.config).includes(role as Role)) throw new Error(`este equipo no tiene el rol ${role}`);
    return ["prompt", project(o), role];
  }, "markdown"),
  preview: output("Preview sin enviar", (o) => ["run", project(o), "--dry-run"]),
  agents: output("Agentes en tu cuenta", () => ["agents"]),
  login: output("Conexión con Anthropic", () => ["login"]),
  init: output("Dónde se guarda todo", () => ["init"]),
  providers: output("Opciones y precios de GPU", () => ["providers"]),
  "gpu-try": output("Cola de GPU simulada", () => ["providers", "simulate"]),
};

export async function readPage(o: Office, q: Query): Promise<Page> {
  const page = PAGES[need(q, "name")];
  if (!page) throw new Error("esa página no existe");
  return page(o, q);
}

const LISTS = {
  sessions: async (o: Office) => o.rows(),

  costDetails: async (o: Office) => ({
    money: o.money(),
    sessionCapUsd: o.project?.config.budget.session_usd ?? 5,
    creditsUsd: o.project?.config.budget.anthropic_monthly_credits_usd ?? null,
    maxMinutes: o.project?.config.limits.max_session_minutes ?? 90,
    rows: o.rows(),
  }),

  creatorBible: async (o: Office, q: Query) => readCreatorBible(o, need(q, "topic")),

  notes: async (o: Office, q: Query) => {
    const { config } = loadProject(o.paths, need(q, "topic"));
    const about = new Map(layoutFor(config).map((l) => [l.path, l.purpose]));
    const files = await readableMemory(o, config.name).list("/");
    return files.map((f) => ({
      path: f.path,
      about:
        about.get(f.path) ??
        (f.path.startsWith("/journal/")
          ? "Resumen (brief) de una jornada"
          : f.path.startsWith("/experiments/")
            ? "Registro de experimento"
            : f.path.startsWith("/premises/")
              ? "Premisa y caminos narrativos"
              : f.path.startsWith("/scripts/")
                ? "Guion y escaleta de rodaje"
                : f.path.startsWith("/kits/")
                  ? "Kit de publicación, portada/thumbnail, capítulos y textos listos para copiar"
                  : f.path === "/creator/perfil.md"
                    ? "Biblia personal viva del creador (contexto biográfico, hobbies, anécdotas y huella de voz)"
                    : /^\/(literature|notes|research)\//.test(f.path)
                  ? "Investigación y fuentes verificadas"
                  : ""),
    }));
  },

  experiments: async (o: Office, q: Query) => {
    const { records, invalid } = await loadLedger(o.memory(need(q, "topic")));
    return {
      records: records.toReversed().map((r) => ({ id: r.id, verdict: r.outcome.verdict === "not_evaluated" ? r.status : r.outcome.verdict, question: clean(r.research_question) })),
      unreadable: invalid.length,
    };
  },

  ideas: async (o: Office): Promise<{ ideas: IdeaRow[]; problem: string | null }> => {
    if (!listTopics(o.paths).includes(EXPLORATION_TOPIC) || !readState(o.paths, EXPLORATION_TOPIC).memory_store_id) return { ideas: [], problem: null };
    const memory = o.memory(EXPLORATION_TOPIC);
    const [text, said] = await Promise.all([memory.read(IDEAS_PATH), memory.read(FEEDBACK_PATH)]);
    const { ideas, problems } = text === null ? { ideas: [], problems: [] } : parseIdeas(clean(text));
    const mine = parseMarks(said);
    problems.push(...mine.problems);
    const marks = new Map(mine.marks.map((m) => [m.id, m]));
    return {
      ideas: orderIdeas(ideas, mine.marks).map((i) => {
        const mark = marks.get(i.id);
        return {
          id: i.id,
          title: i.title,
          score: i.score,
          facts: `Aprox. ${i.estimated_sessions} jornadas, ${i.needs_gpu ? "requiere GPU" : "sin GPU"}, hallada ${i.proposed_at}`,
          sections: [
            ...(i.builds_on ? [["Basada en", i.builds_on] as [string, string]] : []),
            ["Objetivo", i.objective],
            ["Pregunta", i.research_question],
            ["Por qué", i.why],
            ["Primera prueba", i.first_experiment],
            ["Riesgos", i.risks],
          ],
          sources: i.sources,
          mark: mark ? { verdict: mark.verdict, note: mark.note } : null,
        };
      }),
      problem: problems.length ? `Algunos elementos no se pudieron leer: ${problems.join("; ")}.` : null,
    };
  },

  builds: async (o: Office): Promise<BuildRow[]> => {
    const newest = (name: string) => o.sessions.find((s) => s.topic === name)?.createdAt ?? "~"; // one without a session is new
    return listBuilds(o.paths)
      .sort((a, b) => newest(b).localeCompare(newest(a)))
      .map((name) => {
        try {
          return { name, title: loadProject(o.paths, name).config.title, state: buildState(o, name) };
        } catch (e) {
          return { name, title: name, state: "sus ajustes tienen un problema", problem: (e as Error).message };
        }
      });
  },

  build: async (o: Office, q: Query): Promise<BuildInfo> => {
    const name = need(q, "name");
    const { config, dir } = loadProject(o.paths, name);
    const sessions = o.sessions.filter((s) => s.topic === name);
    const spent = sessions.reduce((sum, s) => sum + (s.listCostUsd ?? 0), 0);
    const plan = readState(o.paths, name).memory_store_id ? await o.memory(name).read(PLAN_PATH) : null;
    return {
      name,
      title: config.title,
      facts: `${buildState(o, name)}${spent ? `, $${spent.toFixed(2)} usados en el último mes` : ""}`,
      sections: [
        ["Pediste", config.objective.trim()],
        ...(config.build!.must_have ? [["Debe incluir", config.build!.must_have.trim()] as [string, string]] : []),
        ...(config.build!.style ? [["Estilo", config.build!.style.trim()] as [string, string]] : []),
        ...(existsSync(filesDir(dir)) ? [["Tus archivos", filesDir(dir)] as [string, string]] : []),
        ["Código", codePlace(config)],
      ],
      plan: plan && clean(plan).replace(/^#\s+.*\n+/, ""),
      needsApproval: o.approval(name) === "needed",
      running: sessions.some(isActive),
      lastSession: sessions[0]?.id ?? null,
    };
  },

  preview: async (o: Office, q: Query) => o.preview(need(q, "name")),
  screen: async (o: Office, q: Query) => (await o.screens(need(q, "session"))).text(need(q, "id")),

  rules: async (o: Office) => ROLES.map((role) => ({ role, who: ROLE_PLURAL[role], rules: listRules(o.paths, role) })),

  topics: async (o: Office) => {
    const active = activeTopic(o.paths);
    return listTopics(o.paths).map((name) => {
      let title = "sus ajustes tienen un problema";
      try {
        title = loadProject(o.paths, name).config.title;
      } catch {
        // Said in the title.
      }
      return { name, title, active: name === active };
    });
  },

  schedule: async (o: Office, q: Query) => {
    const loaded = loadProject(o.paths, need(q, "topic"));
    const { schedule } = loaded.config;
    const plan = planSchedule(o.paths, loaded, resultsToken(loaded));
    return { enabled: schedule.enabled, cron: schedule.cron, timezone: schedule.timezone, monthlyUsd: plan.exposure.monthlyUsd, errors: plan.errors.map((e) => o.say(e)) };
  },

  roles: async (o: Office) => (o.project ? [...rolesOf(o.project.config)] : []),
  ready: async (o: Office, q: Query) => o.ready(need(q, "topic")),
  changes: async (o: Office, q: Query) => changesSince(o.client, o.paths, loadProject(o.paths, need(q, "topic")), need(q, "session")),
  env: async (o: Office) => readEnvSettings(o.paths.root),
  floors: async (o: Office) => listStudioFloors(o.paths),
  sketch: async (o: Office, q: Query) => readCoverSketch(o.paths, need(q, "id")),
  gcal: async (o: Office) => readGCalStatus(o),
  youtube: async (o: Office) => readYouTubeStatus(o),
  remoteAuth: async (o: Office) => readRemoteAuthStatus(o.paths),
  accountTeams: async (o: Office) => readAccountTeams(o.client, o.paths, o.sessions),
  team: async (o: Office, q: Query) => {
    const topic = q.get("topic") || activeTopic(o.paths) || o.project?.config.name || "oiga-esto";
    return readTeamConfig(o.paths, topic);
  },
  studio: async (o: Office, q: Query) => {
    const topic = q.get("topic") || activeTopic(o.paths) || o.project?.config.name || "oiga-esto";
    if (!process.env.NODE_TEST_CONTEXT) {
      void syncDeliverablesFromMemory(o, topic).catch(() => {});
    }
    if (process.env.EVERLOOP_GITHUB_TOKEN && !process.env.NODE_TEST_CONTEXT && Date.now() - lastAutoSync > 120_000) {
      lastAutoSync = Date.now();
      void syncMobileInbox(o, topic).catch(() => {});
    }
    if (isGCalReady(o.paths) && !process.env.NODE_TEST_CONTEXT && Date.now() - lastAutoGCalSync > 60_000) {
      lastAutoGCalSync = Date.now();
      void syncGoogleCalendar(o, topic).catch(() => {});
    }
    const curation = await readCuration(o, topic).catch(() => null);
    return {
      ...readStudio(o.paths, topic),
      mobileInboxUrl: mobileInboxUrl(o, topic),
      mobileAppUrl: mobileAppUrl(o.paths),
      curation,
      gcalConnected: isGCalReady(o.paths),
    };
  },
};

export type Lists = { [K in keyof typeof LISTS]: Awaited<ReturnType<(typeof LISTS)[K]>> };

export async function readList(o: Office, q: Query): Promise<unknown> {
  const name = need(q, "name");
  // "build" needs the name of the build too, so that one is called `of`.
  if (!Object.hasOwn(LISTS, name)) throw new Error("esa lista no existe");
  const args = new URLSearchParams(q);
  if (q.has("of")) args.set("name", q.get("of")!);
  return LISTS[name as keyof typeof LISTS](o, args);
}

function buildState(o: Office, name: string): string {
  const last = o.sessions.find((s) => s.topic === name);
  if (!last) return "Sin iniciar";
  const planning = o.approval(name) === "needed";
  if (isActive(last)) return planning ? "Planeando ahora" : "En construcción ahora";
  return planning ? "Esperando tu aprobación del plan" : `Último avance el ${new Date(last.createdAt).toLocaleDateString("es-CO", { timeZone: o.timeZone, month: "short", day: "numeric" })}`;
}


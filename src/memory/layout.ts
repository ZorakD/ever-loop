import type { ProjectConfig } from "../config/schema.ts";
import { experimentJsonSchema } from "../experiments/schema.ts";
import type { MemoryBackend, WriteResult } from "./backend.ts";

/**
 * Canonical layout of a project's research memory.
 *
 * Design goals:
 *  - A new session reads a small, fixed set of "orientation" files first
 *    (`ORIENTATION_FILES`, a few thousand tokens) and retrieves everything
 *    else selectively through indexes. The full history is never loaded.
 *  - History is append-only: journal entries and experiment records are new
 *    files, never rewritten. Summaries are added next to the originals.
 *  - Files have one owner: `cli` files are rewritten by EverLoop; `agent`
 *    files are maintained by the team; `seed` files are created once and then
 *    belong to the team.
 */

export const DIRECTION_PATH = "/direction.md";

export const NO_DIRECTION = `# Direction from the owner

No special direction. Follow \`/state/backlog.md\` and the previous session's
recommendation.
`;

/** How far the team may go with a build, and the checklist if the owner approved it. */
export const APPROVAL_PATH = "/approval.md";

export const PLAN_PATH = "/plan.md";

export const NOT_APPROVED = `# The owner's answer to the plan

**Not approved yet.** Plan, then stop. Build nothing except style sketches.
`;

export const LEFT_TO_TEAM = `# The owner's answer to the plan

**Left to you.** The owner does not want to be asked. Write the plan, then go on
from start to finish: build, test, publish, report.
`;

export type Owner = "cli" | "agent" | "seed";

export interface LayoutEntry {
  path: string;
  owner: Owner;
  purpose: string;
}

export const LAYOUT: readonly LayoutEntry[] = [
  { path: "/README.md", owner: "cli", purpose: "How this memory is organized and the rules for updating it" },
  { path: "/objective.md", owner: "cli", purpose: "Current research objective, question and constraints (from everloop.yaml)" },
  { path: "/direction.md", owner: "cli", purpose: "What the owner wants next. The first entry is in force and outranks the backlog" },
  { path: "/state/session-context.md", owner: "cli", purpose: "Budget, limits and permissions for the next session (rewritten before each manual run)" },
  { path: "/state/current.md", owner: "seed", purpose: "Latest meaningful state: where the research stands and the next recommended experiment" },
  { path: "/state/roadmap.md", owner: "seed", purpose: "Research directions with status (active, promising, stalled, abandoned)" },
  { path: "/state/backlog.md", owner: "seed", purpose: "Prioritized hypotheses not yet tested" },
  { path: "/state/problems.md", owner: "seed", purpose: "Unresolved problems and open questions" },
  { path: "/experiments/index.md", owner: "seed", purpose: "One line per experiment: id, status, verdict, key result. The entry point to experiment history" },
  { path: "/experiments/experiment.schema.json", owner: "cli", purpose: "JSON Schema every experiment record must match" },
  { path: "/experiments/EXP-NNNN.json", owner: "agent", purpose: "Full experiment record. Never rewritten after completion" },
  { path: "/failures.md", owner: "seed", purpose: "Approaches that failed, why, and what would have to change to justify retrying" },
  { path: "/discoveries.md", owner: "seed", purpose: "Findings supported by evidence, with experiment ids and evidence level" },
  { path: "/decisions.md", owner: "seed", purpose: "Decisions with the evidence behind them, including keep, explore or drop for every experiment" },
  { path: "/literature/index.md", owner: "seed", purpose: "Papers and implementations reviewed: link, license, relevance, takeaway" },
  { path: "/literature/<slug>.md", owner: "agent", purpose: "Detailed notes on one paper or repository" },
  { path: "/best/implementations.md", owner: "seed", purpose: "Best-performing implementations: metrics, evidence level, where the code lives" },
  { path: "/journal/YYYY-MM-DD-<session>.md", owner: "agent", purpose: "Session brief for the owner, kept current while the session runs. One file per session; earlier ones are never changed" },
  { path: "/journal/summary-YYYY-MM.md", owner: "agent", purpose: "Monthly rollup of journal entries (originals are kept)" },
];

/** Only for topics in `explore` mode. */
export const EXPLORE_LAYOUT: readonly LayoutEntry[] = [
  { path: "/ideas/shortlist.json", owner: "seed", purpose: "Every proposed topic still open to the owner, ranked by score. `everloop ideas` reads it" },
  { path: "/ideas/feedback.json", owner: "cli", purpose: "What the owner thinks of the ideas: `more` like this, or `no`, not for me" },
  { path: "/ideas/rejected.md", owner: "seed", purpose: "Topics considered and not proposed, or withdrawn, with the reason" },
  { path: "/papers/seen.txt", owner: "agent", purpose: "Papers earlier sessions looked at. Written by the paper tool; do not read it" },
];

/** Everything there is for a topic in `build` mode. It has no experiments. */
export const BUILD_LAYOUT: readonly LayoutEntry[] = [
  { path: "/README.md", owner: "cli", purpose: "How this memory is organized and the rules for updating it" },
  { path: "/objective.md", owner: "cli", purpose: "What the owner wants built, in their words" },
  { path: DIRECTION_PATH, owner: "cli", purpose: "What the owner asked for later. The first entry is in force and outranks the plan" },
  { path: APPROVAL_PATH, owner: "cli", purpose: "Whether the plan is left to the team, needs the owner's yes, or is approved, with the checklist as approved" },
  { path: "/state/session-context.md", owner: "cli", purpose: "Budget and limits for the next session (rewritten before each session)" },
  { path: "/state/current.md", owner: "seed", purpose: "Where the build stands: what works, what is half done, the next step" },
  { path: PLAN_PATH, owner: "agent", purpose: "The plan everybody works from, with the checklist of what done means" },
  { path: "/design.md", owner: "agent", purpose: "How it looks, reads and feels: what developers build from. Written by a designer" },
  { path: "/decisions.md", owner: "seed", purpose: "Decisions with their reason, including every change to the plan once building has begun" },
  { path: "/state/problems.md", owner: "seed", purpose: "Unresolved problems, and what is needed from the owner" },
  { path: "/notes/<slug>.md", owner: "agent", purpose: "What a researcher found out, with sources" },
  { path: "/journal/YYYY-MM-DD-<session>.md", owner: "agent", purpose: "Session brief for the owner, kept current while the session runs. One file per session; earlier ones are never changed" },
];

/** Everything there is for a topic in `content` mode (editorial studio). */
export const CONTENT_LAYOUT: readonly LayoutEntry[] = [
  { path: "/README.md", owner: "cli", purpose: "Cómo está organizada la memoria editorial y quién escribe cada archivo" },
  { path: "/objective.md", owner: "cli", purpose: "Identidad del canal, objetivo y restricciones (desde everloop.yaml)" },
  { path: DIRECTION_PATH, owner: "cli", purpose: "Última instrucción del creador. Manda sobre el backlog y el pipeline" },
  { path: "/state/session-context.md", owner: "cli", purpose: "Presupuesto y límites de la sesión actual" },
  { path: "/state/current.md", owner: "seed", purpose: "Estado actual: qué 1-3 piezas están activas y cuál es el siguiente paso" },
  { path: "/state/pipeline.md", owner: "seed", purpose: "Tablero de progreso: Idea -> Premisa -> Guion -> Escaleta -> Edición -> Publicado" },
  { path: "/biblia.md", owner: "seed", purpose: "Biblia editorial: voz del creador, marco narrativo y equipo real de rodaje" },
  { path: "/creator/perfil.md", owner: "seed", purpose: "Biblia personal viva del creador: contexto vital, hobbies, anécdotas, lugares y huella de expresión (se retroalimenta con cada nota dictada)" },
  { path: "/strategy.md", owner: "seed", purpose: "Mapa competitivo, posicionamiento del canal, metas de crecimiento e independencia con marcas" },
  { path: "/ideas/banco.md", owner: "seed", purpose: "Banco de ideas sueltas con estado y prioridad" },
  { path: "/ideas/sinergias.md", owner: "seed", purpose: "Cruces inesperados, sinergias y Top priorizado del banco" },
  { path: "/ideas/curaduria.json", owner: "seed", purpose: "Propuesta estructurada del Showrunner para perfilar el banco en 1 clic desde la oficina" },
  { path: "/ideas/descartadas.md", owner: "seed", purpose: "Ideas o ángulos descartados y el porqué (para jamás repetirlos)" },
  { path: "/research/index.md", owner: "seed", purpose: "Índice de investigaciones verificadas con fuentes reales" },
  { path: "/research/<slug>.md", owner: "agent", purpose: "Dossier verificado por el Investigador (hechos, nombres reales, links)" },
  { path: "/premises/<slug>.md", owner: "agent", purpose: "Premisa desarrollada con caminos narrativos + ángulo nativo del canal" },
  { path: "/scripts/<slug>.md", owner: "agent", purpose: "Guion completo: 3 opciones de gancho, texto, escaleta A/V y lista de B-roll" },
  { path: "/kits/<slug>.md", owner: "agent", purpose: "Kit de publicación final: 3 recomendaciones de Thumbnail/Portada, títulos, capítulos/timestamps, descripción y captions por plataforma listos para copiar" },
  { path: "/published.md", owner: "seed", purpose: "Videos ya publicados (para referencias cruzadas del universo)" },
  { path: "/decisions.md", owner: "seed", purpose: "Decisiones editoriales tomadas y su razón" },
  { path: "/journal/YYYY-MM-DD-<session>.md", owner: "agent", purpose: "Resumen claro de cada sesión en español. Un archivo por sesión" },
];

export function layoutFor(c: ProjectConfig): readonly LayoutEntry[] {
  if (c.mode === "build") return BUILD_LAYOUT;
  if (c.mode === "content") return CONTENT_LAYOUT;
  return c.mode === "explore" ? [...LAYOUT, ...EXPLORE_LAYOUT] : LAYOUT;
}

/** Files every session reads before doing anything else. Keep them short. */
export const ORIENTATION_FILES = [
  "/README.md",
  "/objective.md",
  "/direction.md",
  "/state/session-context.md",
  "/state/current.md",
  "/experiments/index.md",
  "/failures.md",
] as const;

function orientationFor(c: ProjectConfig): readonly string[] {
  if (c.mode === "build") return BUILD_LAYOUT.slice(0, BUILD_LAYOUT.findIndex((e) => e.path === PLAN_PATH) + 1).map((e) => e.path);
  if (c.mode === "content") {
    return ["/README.md", "/objective.md", DIRECTION_PATH, "/state/session-context.md", "/state/current.md", "/state/pipeline.md", "/biblia.md", "/creator/perfil.md", "/strategy.md"];
  }
  if (c.mode !== "explore") return ORIENTATION_FILES;
  const shared = ORIENTATION_FILES.filter((f) => f !== "/experiments/index.md" && f !== "/failures.md");
  return [...shared, ...EXPLORE_LAYOUT.map((e) => e.path).filter((path) => path.startsWith("/ideas/"))];
}

function bullet(items: readonly string[], empty = "_(none)_"): string {
  return items.length ? items.map((i) => `- ${i}`).join("\n") : empty;
}

export function renderReadme(c: ProjectConfig): string {
  const rows = layoutFor(c).map((e) => `| \`${e.path}\` | ${e.owner} | ${e.purpose} |`).join("\n");
  if (c.mode === "build") return renderBuildReadme(c, rows);
  if (c.mode === "content") return renderContentReadme(c, rows);
  return `# Research memory

This store is the long-term memory of one EverLoop topic. It survives
between sessions; the sandbox does not.

## Read first, every session

${orientationFor(c).map((f) => `1. \`${f}\``).join("\n")}

Then read only what the next experiment needs: specific experiment records,
literature notes, or journal entries found through the indexes.

## Layout

| Path | Owner | Purpose |
|---|---|---|
${rows}

Owners: **cli** files are written by EverLoop on the owner's behalf; do not
edit them. **seed** files were created once and are yours to maintain.
**agent** files are created by you.

The manager maintains the shared files (state, indexes, decisions, journal).
Researchers write only \`/literature/<slug>.md\`. Developers write experiment
records only through the experiment harness. This avoids two agents
overwriting each other.

## Rules

1. Never delete or rewrite history. Experiment records are final once
   completed or failed; corrections go in a new record or in a note that
   references the old one. Journal entries are one new file per session.
2. Keep orientation files short (under ~8 KB each). When \`/state/current.md\`
   or an index grows, summarize older content into a dated summary file and
   keep a link to it.
3. Every claim in \`/discoveries.md\` cites an experiment id and an evidence
   level (theoretical, simulated, cpu_proxy, cpu_model, gpu_measured).
4. Before proposing an experiment, check \`/experiments/index.md\` and
   \`/failures.md\`. Repeating an approach requires a stated methodology
   change or a reproducibility purpose.
5. One file per memory, at most 100 KB. Prefer many small files.
6. Never write credentials, tokens or personal data here.
`;
}

function renderBuildReadme(c: ProjectConfig, rows: string): string {
  return `# Memory of a build

This store is the long-term memory of one thing EverLoop builds for its
owner. It survives between sessions; the sandbox does not. The code is in the
repository, not here.

## Read first, every session

${orientationFor(c).map((f) => `1. \`${f}\``).join("\n")}

\`/plan.md\` does not exist before the first plan is written.

## Layout

| Path | Owner | Purpose |
|---|---|---|
${rows}

Owners: **cli** files are written by EverLoop on the owner's behalf; do not
edit them. **seed** files were created once and are yours to maintain.
**agent** files are created by you.

The manager maintains the shared files (plan, state, decisions, journal).
Researchers write only \`/notes/<slug>.md\`, designers only \`/design.md\`.
Developers and testers write nothing here.

## Rules

1. Journal entries are one new file per session. Never rewrite earlier ones.
2. Keep the files that are read first short (under ~8 KB each).
3. One file per memory, at most 100 KB. No code, except a few lines.
4. Never write credentials, tokens or personal data here.
`;
}

function renderContentReadme(c: ProjectConfig, rows: string): string {
  return `# Memoria editorial (${c.title})

Este archivador es la memoria persistente del canal. Sobrevive entre sesiones; el contenedor temporal no.

## Leer primero en cada sesión

${orientationFor(c).map((f) => `1. \`${f}\``).join("\n")}

Luego lee únicamente el banco de ideas, dossiers, premisas o guiones que la sesión necesite.

## Estructura

| Archivo | Dueño | Propósito |
|---|---|---|
${rows}

Dueños: **cli** los reescribe EverLoop automáticamente (no editar). **seed** se crearon una vez y los mantiene el equipo. **agent** los crea el equipo.

Para evitar conflictos:
- **Showrunner (manager):** mantiene los archivos compartidos (\`/state/*\`, \`/ideas/*\`, \`/creator/perfil.md\`, \`/decisions.md\`, \`/published.md\`, \`/research/index.md\`, \`/journal/*\`) y publica en GitHub.
- **Investigador (researcher):** escribe únicamente \`/research/<slug>.md\`.
- **Guionista (designer):** escribe únicamente \`/premises/<slug>.md\` y \`/scripts/<slug>.md\`.
- **Director Creativo (tester):** no edita guiones directamente; escribe su auditoría en \`/workspace/reviews/<slug>.md\` y reporta al Showrunner.

## Reglas

1. Nunca borres ni reescribas entradas anteriores en \`/journal/\`. Un archivo nuevo por sesión.
2. Mantén los archivos de orientación cortos (menos de ~8 KB).
3. Antes de proponer un tema o ángulo, revisa \`/ideas/descartadas.md\` y \`/published.md\`.
4. Todo dato, estudio, nombre técnico o noticia debe llevar fuente verificada en \`/research/<slug>.md\`.
5. Nunca guardes contraseñas, tokens ni datos sensibles aquí.
`;
}

function renderContentObjective(c: ProjectConfig): string {
  const lines = [
    `# Canal: ${c.title}`,
    "",
    `Topic id: \`${c.name}\``,
    "",
    "## Objetivo editorial",
    "",
    c.objective.trim(),
    "",
    ...(c.research_question ? ["## Pregunta editorial", "", c.research_question.trim(), ""] : []),
    "## Restricciones y reglas clave",
    "",
    bullet(c.constraints.notes),
    "",
    "_Generado desde everloop.yaml. Las indicaciones más recientes están en `/direction.md`._",
    "",
  ];
  return lines.join("\n");
}

function renderJob(c: ProjectConfig): string {
  const { must_have, style } = c.build!;
  const section = (title: string, text: string | undefined) => (text ? `## ${title}\n\n${text.trim()}\n\n` : "");
  return `# What to build: ${c.title}

Name: \`${c.name}\`

${section("What the owner wants", c.objective)}${section("It must have, or must never do", must_have)}${section("Sites, apps or styles the owner likes", style)}${section("Constraints", c.constraints.notes.map((n) => `- ${n}`).join("\n"))}_This file is generated from the owner's settings. Later wishes are in \`/direction.md\`._
`;
}

export function renderObjective(c: ProjectConfig): string {
  if (c.mode === "build") return renderJob(c);
  if (c.mode === "content") return renderContentObjective(c);
  const cons = c.constraints;
  const lines = [
    `# Objective: ${c.title}`,
    "",
    `Topic id: \`${c.name}\``,
    "",
    "## Objective",
    "",
    c.objective.trim(),
    "",
    "## Research question",
    "",
    c.research_question!.trim(),
    "",
    "## Constraints",
    "",
    bullet([
      ...(cons.target_vram_gb.length ? [`Target VRAM: ${cons.target_vram_gb.join(", ")} GB`] : []),
      ...(cons.preferred_language ? [`Preferred implementation language for production code: ${cons.preferred_language}`] : []),
      ...(cons.local_inference ? ["Must run locally on consumer hardware"] : []),
      ...(cons.licenses_allowed.length ? [`Licenses acceptable for adopted code and weights: ${cons.licenses_allowed.join(", ")}`] : []),
      ...cons.notes,
    ]),
    "",
    "## Research subjects (read-only)",
    "",
    bullet(c.subjects.map((s) => `${s.name}: ${s.url} (${s.access})${s.notes ? ` - ${s.notes}` : ""}`)),
    "",
    "_This file is generated from everloop.yaml. Edit the topic file, not this memory._",
    "",
  ];
  return lines.join("\n");
}

export interface SessionContext {
  sessionBudgetUsd: number;
  remainingTodayUsd: number | null;
  remainingMonthUsd: number | null;
  /** Null for a build. */
  maxExperiments: number | null;
  maxMinutes: number;
  gpuEnabled: boolean;
  gpuProviders: string[];
  generatedAt: string;
  trigger: "manual" | "scheduled";
}

export function renderSessionContext(ctx: SessionContext): string {
  const money = (v: number | null) => (v === null ? "unknown (scheduled run)" : `$${v.toFixed(2)}`);
  return `# Session context

Generated ${ctx.generatedAt} for a ${ctx.trigger} session.

| Item | Value |
|---|---|
| Hard spend cap for this session, shared by the whole team (platform-enforced) | $${ctx.sessionBudgetUsd.toFixed(2)} |
| Budget remaining today, before this session | ${money(ctx.remainingTodayUsd)} |
| Budget remaining this month, before this session | ${money(ctx.remainingMonthUsd)} |
${ctx.maxExperiments === null ? "" : `| Maximum experiments this session | ${ctx.maxExperiments} |\n`}| Time box | ${ctx.maxMinutes} minutes |
| GPU execution | ${ctx.gpuEnabled ? `enabled (${ctx.gpuProviders.join(", ")})` : "disabled: CPU only"} |

When the session cap is reached the platform pauses every agent mid-step. Save
progress to memory early and often, and finish the session report before
you are close to the cap.

If this file is older than the current session (scheduled runs do not
rewrite it), treat the money rows as unknown and use the limits above.
`;
}

const BUILD_SEEDS: Record<string, string> = {
  "/state/current.md": `# Current state

_No sessions have run yet._ There is no plan and no code.
`,
  "/state/problems.md": `# Unresolved problems, and what is needed from the owner

_(none yet)_
`,
  "/decisions.md": `# Decisions

| Date | Decision | Reason |
|---|---|---|
`,
};

const CONTENT_SEEDS: Record<string, string> = {
  "/state/current.md": `# Estado actual

_Todavía no se ha corrido ninguna sesión._ Revisa \`/state/pipeline.md\` y \`/ideas/banco.md\`.
`,
  "/state/pipeline.md": `# Pipeline de contenido

Flujo: **Idea → Premisa → Guion → Escaleta → Edición → Publicado**

Solo mantener 2 o 3 piezas activas al mismo tiempo para avanzar con profundidad sin abrumar.

| Pieza | Fase actual | Próximo paso concreto | Archivos |
|---|---|---|---|
`,
  "/biblia.md": `# Biblia Editorial

_(Completa este archivo con la voz, estructura y capacidades de rodaje del canal.)_
`,
  "/creator/perfil.md": `# Biblia Personal Viva del Creador

_(Contexto vital, hobbies, lugares habituales, anécdotas reales y forma natural de expresarse del creador. El Showrunner consulta este perfil para conectar ideas abstractas con vivencias reales y lo enriquece cuando el creador dicta nuevos detalles.)_

## Bitácora viva auto-retroalimentada
`,
  "/strategy.md": `# Estrategia, Panorama y Posicionamiento

## Dónde estamos y a dónde vamos
_(Estado del canal, metas de crecimiento y posicionamiento.)_

## Panorama competitivo y referentes
_(Qué otros contenidos existen alrededor, qué está saturado y qué brechas podemos aprovechar.)_

## Marcas, viajes e independencia editorial
- **Regla de oro:** Las invitaciones, viajes o préstamos de marcas nunca compran ni suavizan el criterio crítico del creador. La credibilidad es el activo principal del canal.
`,
  "/ideas/banco.md": `# Banco de ideas

_(Vacío todavía.)_
`,
  "/ideas/sinergias.md": `# Sinergias y cruces entre ideas

Propuestas del Showrunner + Investigador conectando ideas sueltas del banco en piezas con enfoque propio.

_(Sin cruces todavía. Usa "Perfilar banco" en el Banco de ideas cuando quieras analizar y pulir tus ideas.)_
`,
  "/ideas/curaduria.json": `{}\n`,
  "/ideas/descartadas.md": `# Ideas y ángulos descartados

| Fecha | Idea / Enfoque | Por qué se descartó |
|---|---|---|
`,
  "/research/index.md": `# Índice de investigaciones verificadas

| Tema | Archivo | Datos clave verificados |
|---|---|---|
`,
  "/published.md": `# Videos publicados

| Video | Plataforma | Notas para futuras conexiones |
|---|---|---|
`,
  "/decisions.md": `# Decisiones editoriales

| Fecha | Decisión | Razón |
|---|---|---|
`,
};

export function seedFiles(c: ProjectConfig): Record<string, string> {
  if (c.mode === "build") return BUILD_SEEDS;
  if (c.mode === "content") return CONTENT_SEEDS;
  return {
    "/state/current.md": `# Current state

_No sessions have run yet._

## Where the research stands

Nothing has been tested. Start from \`/state/backlog.md\`.

## Next recommended experiment

The top item in \`/state/backlog.md\`.
`,
    "/state/roadmap.md": `# Roadmap

| Direction | Status | Evidence | Notes |
|---|---|---|---|
`,
    "/state/backlog.md": `# Hypothesis backlog

Ordered by priority. Each item: hypothesis, why it is promising, the cheapest
test that could falsify it, and an estimated cost.

_(empty)_
`,
    "/state/problems.md": `# Unresolved problems

_(none yet)_
`,
    "/experiments/index.md": `# Experiment index

| Id | Date | Status | Evidence | Verdict | Question | Key result |
|---|---|---|---|---|---|---|
`,
    "/failures.md": `# Failed approaches

Each entry: approach, experiment ids, why it failed, and what would have to
change to justify trying again.

_(none yet)_
`,
    "/discoveries.md": `# Discoveries

Each entry cites experiment ids and an evidence level.

_(none yet)_
`,
    "/decisions.md": `# Decisions

| Date | Decision | Evidence | Alternatives considered |
|---|---|---|---|
`,
    "/literature/index.md": `# Literature and implementations reviewed

| Title | Link | License | Relevance | Takeaway | Notes file |
|---|---|---|---|---|---|
`,
    ...(c.mode === "explore"
      ? {
          "/ideas/shortlist.json": `{ "ideas": [] }\n`,
          "/ideas/feedback.json": `{ "feedback": [] }\n`,
          "/ideas/rejected.md": `# Topics not proposed

| Date | Topic | Reason |
|---|---|---|
`,
        }
      : {}),
    "/best/implementations.md": `# Best implementations

| Task | Implementation | Key metrics | Evidence | Experiment | Code location |
|---|---|---|---|---|---|
`,
  };
}

/**
 * Bring a memory up to date with the layout. CLI-owned files are rewritten;
 * seed files are created only if absent, so agent edits are never clobbered.
 */
export async function syncLayout(
  backend: MemoryBackend,
  c: ProjectConfig,
  extra: { backlog?: string; sessionContext?: SessionContext; direction?: string; approval?: string } = {},
): Promise<Record<string, WriteResult>> {
  const results: Record<string, WriteResult> = {};
  results["/README.md"] = await backend.write("/README.md", renderReadme(c));
  results["/objective.md"] = await backend.write("/objective.md", renderObjective(c));
  if (c.mode === "build") results[APPROVAL_PATH] = await backend.write(APPROVAL_PATH, extra.approval ?? NOT_APPROVED);
  else if (c.mode !== "content") {
    results["/experiments/experiment.schema.json"] = await backend.write(
      "/experiments/experiment.schema.json",
      JSON.stringify(experimentJsonSchema(), null, 1) + "\n",
    );
  }
  results[DIRECTION_PATH] = await backend.write(DIRECTION_PATH, extra.direction ?? NO_DIRECTION);
  if (extra.sessionContext) {
    results["/state/session-context.md"] = await backend.write("/state/session-context.md", renderSessionContext(extra.sessionContext));
  }
  const seeds = seedFiles(c);
  if (extra.backlog) seeds["/state/backlog.md"] = extra.backlog;
  for (const [path, content] of Object.entries(seeds)) {
    results[path] = await backend.write(path, content, { ifAbsent: true });
  }
  return results;
}

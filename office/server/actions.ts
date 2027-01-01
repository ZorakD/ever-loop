import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { provision } from "../../src/anthropic/provision.ts";
import { answerBuild, continueSession, downloadOutputs, messageSession, raiseCap, startSession, stopSession, wrapUpRunning, WRAP_UP_USD } from "../../src/anthropic/sessions.ts";
import { createBuild, filesDir, nameProblem } from "../../src/builds.ts";
import { requireTopic, resultsToken } from "../../src/cli/commands.ts";
import type { LoadedProject } from "../../src/config/load.ts";
import { checkResultsRepository } from "../../src/github.ts";
import { DIRECTION_PATH } from "../../src/memory/layout.ts";
import { projectStateDir } from "../../src/paths.ts";
import { addRule, ensureRules, listRules, removeRule } from "../../src/rules.ts";
import { ROLES } from "../../src/anthropic/resources.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, addDirection, EXPLORATION_TOPIC, IDEAS_PATH, markIdea, parseIdeas } from "../../src/topics.ts";
import { acceptBoardSuggestion, appendCreatorBibleNote, applyCuration, autoCategorize, cleanDates, createMobileQrPage, dismissBoardSuggestion, PILLAR_IDS, PILLAR_STATES, PRIORITIES, pushMobileAgenda, readStudio, reorderBoardItem, resolveItemPriority, saveCreatorBible, saveStudio, setAutoNudgePref, slugId, STAGES, STATUSES, syncAllMobile } from "./content.ts";
import { nudgeRawSeeds, nudgeSingleIdea, suggestIdeasBatch } from "./nudge.ts";
import { EFFORT_LEVELS, MODEL_IDS, skillId } from "../../src/config/schema.ts";
import { ENV_KEYS, writeEnvKey } from "./env.ts";
import { updateBudgetLimits } from "./budget.ts";
import { renameStudioFloor, setFloorArchived } from "./floors.ts";
import { disconnectGCal, isGCalReady, saveGCalKey, syncGoogleCalendar } from "./gcal.ts";
import { archiveUnusedTeams } from "./leftovers.ts";
import { OWNER_RECOVERY_EMAIL, saveEmailRecoveryToVault, saveMasterPasswordToVault } from "./remoteAuth.ts";
import { checkGeminiKey, generateCoverSketch, SKETCH_ASPECTS } from "./sketch.ts";
import { evaluateIdeaUpdateMomentum, evaluatePromotionMomentum, evaluateSessionStartMomentum, setPendingMomentum } from "./momentum.ts";
import { updateTeamMember } from "./team.ts";
import { backupPrivateVault, restorePrivateVault, scheduleVaultBackup, vaultStatus } from "./vault.ts";
import { disconnectYouTube, maybeGiveYouTubeNumbersBeforeStart, saveYouTubeKey, setYouTubeLearnFromViews, syncYouTubeMetricsToMemory } from "./youtube.ts";
import type { Office } from "./office.ts";

/**
 * Everything the owner can do from the office. The browser asks for a yes
 * before it sends an action that may spend money, and names the amount. The
 * limits themselves are checked here, by the same functions the CLI uses.
 */

const text = (max: number) => z.string().trim().max(max);
const name = z.string().regex(/^[a-z][a-z0-9-]{1,47}$/, "usa minúsculas, números y guiones, empezando por una letra");
const note = text(20_000).optional();
const spend = {
  usd: z.number().min(0.5).max(1000),
  /** The owner saw that it goes over today's limit, and said yes. */
  overDaily: z.boolean().default(false),
  withoutPublishing: z.boolean().default(false),
};

const isoDate = z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/, "usa formato AAAA-MM-DD").optional();
const datesSchema = z.object({ script: isoDate, shoot: isoDate, edit: isoDate, publish: isoDate }).optional();
const pillarsSchema = z.partialRecord(z.enum(PILLAR_IDS), z.enum(PILLAR_STATES)).optional();

export const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("tell"), session: z.string(), text: text(20_000).min(1), now: z.boolean() }),
  z.object({ action: z.literal("raise"), session: z.string(), usd: spend.usd, overDaily: spend.overDaily, note }),
  z.object({ action: z.literal("wrap-up"), session: z.string() }),
  z.object({ action: z.literal("stop"), session: z.string() }),
  z.object({ action: z.literal("start"), topic: name, note, ideaId: z.string().max(80).optional(), ...spend }),
  z.object({ action: z.literal("continue"), session: z.string(), wrapUp: z.boolean(), note, usd: spend.usd, overDaily: spend.overDaily }),
  z.object({ action: z.literal("answer"), build: name, kind: z.enum(["approve", "change", "more"]), note, ...spend }),
  z.object({ action: z.literal("new-build"), name, goal: text(20_000).min(20, "descríbelo un poco más, en una o dos frases"), repository: z.string().optional(), askFirst: z.boolean() }),
  z.object({ action: z.literal("update-team"), topic: name }),
  z.object({ action: z.literal("mark-idea"), id: z.string(), verdict: z.enum(["more", "no"]).nullable(), note }),
  z.object({ action: z.literal("idea-to-topic"), id: z.string() }),
  z.object({ action: z.literal("new-topic"), name, goal: text(4000).min(20, "descríbelo un poco más, en una o dos frases") }),
  z.object({ action: z.literal("switch-topic"), topic: name }),
  z.object({ action: z.literal("steer"), topic: name, text: text(20_000).min(1) }),
  z.object({ action: z.literal("add-rule"), role: z.enum(ROLES), text: text(2000).min(1) }),
  z.object({ action: z.literal("remove-rule"), role: z.enum(ROLES), index: z.number().int().min(0), rule: z.string() }),
  z.object({ action: z.literal("open-rules"), role: z.enum(ROLES) }),
  z.object({ action: z.literal("open-build-files"), build: name }),
  z.object({ action: z.literal("preview"), build: name }),
  z.object({ action: z.literal("open-preview"), build: name }),
  z.object({ action: z.literal("open-results"), topic: name }),
  z.object({ action: z.literal("schedule-on"), topic: name }),
  z.object({ action: z.literal("pause"), topic: name, paused: z.boolean() }),
  z.object({ action: z.literal("sync") }),
  z.object({ action: z.literal("schema") }),
  z.object({ action: z.literal("set-env"), name: z.enum(ENV_KEYS), value: z.string().trim().min(1, "escribe un valor primero").max(2000) }),
  z.object({ action: z.literal("clear-env"), name: z.enum(ENV_KEYS) }),
  z.object({ action: z.literal("add-idea"), topic: name, title: text(200).min(2, "escribe un título primero"), note: text(2000).default(""), group: text(80).default(""), channels: z.array(name).max(4).optional(), parentId: z.string().max(64).optional(), toPipeline: z.boolean().default(false), priority: z.enum(PRIORITIES).optional() }),
  z.object({
    action: z.literal("update-idea"),
    topic: name,
    id: z.string().min(1),
    title: text(200).min(2).optional(),
    note: text(2000).optional(),
    appendNote: text(2000).optional(),
    group: text(80).optional(),
    channels: z.array(name).max(4).optional(),
    pillars: pillarsSchema,
    questions: z.array(text(300)).max(8).optional(),
    needsQuestions: z.boolean().optional(),
    status: z.enum(STATUSES).optional(),
    stage: z.enum(STAGES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    dates: datesSchema,
    nextStep: text(400).optional(),
    discardReason: text(400).optional(),
    touch: z.boolean().optional(),
    promoteFirst: z.boolean().optional(),
  }),
  z.object({ action: z.literal("delete-idea"), topic: name, id: z.string().min(1) }),
  z.object({
    action: z.literal("reorder-idea"),
    topic: name,
    id: z.string().min(1),
    status: z.enum(STATUSES),
    beforeId: z.string().max(120).nullable().optional(),
    priority: z.enum(PRIORITIES).optional(),
    unifiedActive: z.boolean().optional(),
  }),
  z.object({ action: z.literal("nudge-idea"), topic: name, id: z.string().max(120).optional() }),
  z.object({ action: z.literal("set-auto-nudge"), topic: name, enabled: z.boolean() }),
  z.object({
    action: z.literal("generate-suggestions"),
    topic: name,
    focus: text(400).optional(),
    channel: z.string().max(48).optional(),
    count: z.number().int().min(2).max(6).optional(),
  }),
  z.object({
    action: z.literal("accept-suggestion"),
    topic: name,
    id: z.string().min(1).max(120),
    toPipeline: z.boolean().default(false),
    channels: z.array(name).max(4).optional(),
  }),
  z.object({
    action: z.literal("dismiss-suggestion"),
    topic: name,
    id: z.string().max(120).optional(),
    clearAll: z.boolean().default(false),
  }),
  z.object({ action: z.literal("set-cadence"), topic: name, current: text(120).min(1), target: text(120).min(1), horizon: text(120).min(1), notes: text(500).optional() }),
  z.object({ action: z.literal("sync-mobile"), topic: name }),
  z.object({ action: z.literal("open-mobile-qr") }),
  z.object({ action: z.literal("apply-curation"), topic: name, dismiss: z.boolean().default(false) }),
  z.object({ action: z.literal("save-creator-bible"), topic: name, text: text(40_000).min(10, "la biblia no puede quedar vacía") }),
  z.object({ action: z.literal("append-creator-bible"), topic: name, note: text(4_000).min(2, "dicta o escribe un recuerdo o contexto primero") }),
  z.object({
    action: z.literal("update-member"),
    topic: name,
    role: z.enum(ROLES),
    model: z.enum(MODEL_IDS).optional(),
    effort: z.enum(EFFORT_LEVELS).optional(),
    skills: z.array(skillId).max(20).optional(),
  }),
  z.object({ action: z.literal("backup-vault") }),
  z.object({ action: z.literal("restore-vault") }),
  z.object({ action: z.literal("gcal-key"), file: z.string().min(1).max(40_000) }),
  z.object({ action: z.literal("gcal-sync"), topic: name }),
  z.object({ action: z.literal("gcal-disconnect") }),
  z.object({ action: z.literal("test-gemini-key") }),
  z.object({
    action: z.literal("generate-sketch"),
    topic: name,
    id: z.string().min(1).max(80),
    aspect: z.enum(SKETCH_ASPECTS),
    prompt: text(2000).optional(),
  }),
  z.object({
    action: z.literal("rename-floor"),
    topic: name,
    label: text(36).min(2, "escribe un nombre corto de al menos 2 letras"),
    title: text(120).min(2, "escribe un título de al menos 2 letras"),
  }),
  z.object({
    action: z.literal("archive-floor"),
    topic: name,
    archived: z.boolean(),
  }),
  z.object({
    action: z.literal("archive-account-teams"),
    group: z.enum(["leftOver", "elsewhere"]),
  }),
  z.object({
    action: z.literal("set-budget-limits"),
    sessionUsd: z.number().min(0.5).max(1000),
    dailyUsd: z.number().min(0.5).max(5000),
    monthlyUsd: z.number().min(0.5).max(20000),
  }),
  z.object({ action: z.literal("youtube-key"), file: z.string().min(1).max(40_000) }),
  z.object({ action: z.literal("youtube-sync"), topic: name }),
  z.object({ action: z.literal("youtube-toggle-learn"), topic: name, enabled: z.boolean() }),
  z.object({ action: z.literal("youtube-disconnect") }),
  z.object({
    action: z.literal("save-master-password"),
    password: z.string().trim().min(8, "elige una Contraseña Maestra de al menos 8 caracteres").max(200),
  }),
  z.object({
    action: z.literal("save-email-recovery"),
    appPassword: z.string().trim().min(16, "pega las 16 letras de tu Contraseña de aplicación de Google").max(64),
  }),
  z.object({
    action: z.literal("unlock-remote-session"),
    anthropicKey: z.string().trim().min(10).max(500),
    githubToken: z.string().trim().min(10).max(500),
    geminiKey: z.string().trim().max(500).optional(),
  }),
]);

export type Action = z.input<typeof actionSchema>;

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Do it, and say in a sentence what happened. */
export async function act(o: Office, a: z.output<typeof actionSchema>): Promise<string> {
  const { client, paths } = o;
  switch (a.action) {
    case "tell":
      await messageSession(client, running(o, a.session).id, a.text, { now: a.now });
      return a.now ? "Enviado. Interrumpimos al equipo para que lo lea ya mismo." : "Enviado. El Showrunner lo leerá en su siguiente paso.";

    case "raise": {
      const s = running(o, a.session);
      const r = await raiseCap({ client, paths, project: requireTopic(s.topic!, paths), sessionId: s.id, addUsd: a.usd, note: a.note || undefined, ignoreDaily: a.overDaily });
      return `Ahora la jornada puede gastar hasta ${usd(r.capUsd)}.`;
    }

    case "wrap-up": {
      const r = await wrapUpRunning({ client, paths, sessionId: running(o, a.session).id });
      return `Le pedimos al equipo que cierre la jornada. El tope quedó en ${usd(r.capUsd)}.`;
    }

    case "stop":
      await stopSession(client, running(o, a.session).id);
      return "Le indicamos al equipo que detenga la jornada. Puede tardar unos segundos.";

    case "start": {
      const project = await getReady(o, a.topic, a.withoutPublishing);
      await startSession({ client, paths, project, note: a.note || undefined, resultsToken: resultsToken(project), capUsd: a.usd, ignoreDaily: a.overDaily });
      if (a.ideaId) {
        try {
          const board = readStudio(paths, a.topic);
          const idx = board.items.findIndex((i) => i.id === a.ideaId);
          if (idx >= 0) {
            const cur = board.items[idx]!;
            board.items[idx] = {
              ...cur,
              status: cur.status === "seed" ? "pipeline" : cur.status,
              touchedAt: Date.now(),
              updatedAt: new Date().toISOString().slice(0, 10),
            };
            await saveStudio(o, a.topic, board, { skipGCal: true });
          }
        } catch {
          // Non-blocking trajectory touch.
        }
      }
      try {
        const board = readStudio(paths, a.topic);
        setPendingMomentum(evaluateSessionStartMomentum(board));
      } catch {
        // Ignore non-content topics.
      }
      if (!process.env.NODE_TEST_CONTEXT) {
        void nudgeRawSeeds(o, a.topic, 50).catch(() => {});
      }
      return "¡Jornada iniciada! Corre en la nube de Anthropic (y analizamos en segundo plano cualquier semilla pendiente de empujón).";
    }

    case "continue": {
      const s = o.sessions.find((x) => x.id === a.session);
      if (!s?.topic) throw new Error("esa jornada no está entre las jornadas recientes de EverLoop");
      if (!o.isBeside(s.topic) && s.topic !== activeTopic(paths)) await o.run(["topic", "switch", s.topic, "--yes"]);
      else await wake(o, s.topic);
      const contProj = requireTopic(s.topic, paths);
      if (o.teamNeeds(contProj) === "update") {
        await provision({ client, paths, project: contProj });
        scheduleVaultBackup(paths);
      }
      const addUsd = a.wrapUp ? WRAP_UP_USD : a.usd;
      await continueSession({ client, paths, project: contProj, sessionId: s.id, addUsd, wrapUp: a.wrapUp, note: a.note || undefined, ignoreDaily: a.overDaily });
      if (!process.env.NODE_TEST_CONTEXT) {
        void nudgeRawSeeds(o, s.topic, 50).catch(() => {});
      }
      return `La jornada volvió a arrancar con hasta ${usd(addUsd)} adicionales.`;
    }

    case "answer": {
      const project = await getReady(o, a.build, a.withoutPublishing);
      if (a.kind === "change" && !a.note) throw new Error("indica primero qué quieres cambiar");
      await answerBuild({ client, paths, project, kind: a.kind, note: a.note || undefined, usd: a.usd, resultsToken: resultsToken(project), ignoreDaily: a.overDaily });
      return `El equipo está trabajando con tope de ${usd(a.usd)}. Puedes cerrar esta pestaña cuando quieras.`;
    }

    case "new-build": {
      const problem = nameProblem(paths, a.name) ?? (a.repository ? await repositoryProblem(a.repository) : null);
      if (problem) throw new Error(problem);
      createBuild(paths, { name: a.name, goal: a.goal, repository: a.repository || undefined, askFirst: a.askFirst });
      return `${a.name} quedó guardado. Todavía no ha arrancado nada.`;
    }

    case "update-team":
      await o.run(["provision", a.topic]);
      if (o.teamNeeds(requireTopic(a.topic, paths))) throw new Error("el equipo todavía no quedó actualizado");
      scheduleVaultBackup(paths);
      return "El equipo quedó actualizado en Anthropic (gratis, $0).";

    case "mark-idea": {
      const mark = await markIdea(o.memory(EXPLORATION_TOPIC), await idea(o, a.id), a.verdict, a.note);
      return mark ? "Guardado. La próxima jornada de exploración lo leerá primero." : "Marca eliminada.";
    }

    case "idea-to-topic": {
      const { slug } = await idea(o, a.id);
      await o.run(["topic", "new", "--from", a.id]);
      return `El canal ${slug} quedó creado. Cámbiate a él cuando quieras trabajarlo.`;
    }

    case "new-topic":
      await o.run(["topic", "new", a.name, "--goal", a.goal]);
      scheduleVaultBackup(paths);
      return `El canal ${a.name} quedó creado. Cámbiate a él cuando quieras trabajarlo.`;

    case "switch-topic": {
      const before = activeTopic(paths);
      await o.run(["topic", "switch", a.topic, "--yes"]);
      scheduleVaultBackup(paths);
      return `Canal activo: ${a.topic}.${before && before !== a.topic ? ` ${before} conserva toda su memoria y entregas.` : ""}`;
    }

    case "steer": {
      const direction = addDirection(requireTopic(a.topic, paths).dir, a.text);
      if (readState(paths, a.topic).memory_store_id) await o.memory(a.topic).write(DIRECTION_PATH, direction);
      scheduleVaultBackup(paths);
      return "Instrucción fija guardada. El Showrunner la seguirá desde la próxima jornada hasta que la cambies.";
    }

    case "add-rule":
      addRule(paths, a.role, a.text);
      scheduleVaultBackup(paths);
      return "Regla agregada. El equipo la recibirá antes de su próxima jornada.";

    case "remove-rule": {
      // The file may have been edited since the list was shown.
      if (listRules(paths, a.role)[a.index] !== a.rule) throw new Error("las reglas cambiaron mientras tanto, así que no se eliminó nada. Revisa la lista de nuevo");
      const removed = removeRule(paths, a.role, a.index);
      scheduleVaultBackup(paths);
      return `Regla eliminada: ${removed}`;
    }

    case "open-rules": {
      const file = ensureRules(paths, a.role);
      o.open(file);
      return `Abierto: ${file}`;
    }

    case "open-build-files": {
      const folder = filesDir(requireTopic(a.build, paths).dir);
      mkdirSync(folder, { recursive: true });
      o.open(folder);
      return `Guárdalos en ${folder}. El equipo los recibirá en la próxima jornada.`;
    }

    case "preview":
      await o.makePreview(a.build);
      return "Vercel está construyendo el preview. Tarda uno o dos minutos.";

    case "open-preview":
      await o.openPreview(a.build);
      return "Ahora cualquiera con el link puede abrirlo.";

    case "open-results":
      for (const s of o.sessions.filter((x) => x.topic === a.topic)) {
        if (!(await downloadOutputs(client, paths, a.topic, s.id)).length) continue;
        const folder = join(projectStateDir(paths, a.topic), "sessions", s.id, "outputs");
        o.open(folder);
        return `Abierto: ${folder}`;
      }
      return "El equipo todavía no ha generado archivos descargables en este PC.";

    case "schedule-on":
      if (!requireTopic(a.topic, paths).config.schedule.enabled) {
        throw new Error(`las jornadas automáticas están apagadas en topics/${a.topic}/everloop.yaml. Para permitirlas, cambia enabled a true en schedule`);
      }
      await o.run(["schedule", a.topic, "--apply", "--yes"]);
      return "Jornadas automáticas activadas.";

    case "pause":
      await o.run([a.paused ? "pause" : "resume", a.topic]);
      return a.paused
        ? `${a.topic} quedó en pausa: no iniciarán jornadas nuevas hasta que lo reanudes (si hay una corriendo, termina normal).`
        : `${a.topic} ya puede iniciar jornadas de nuevo.`;

    case "sync":
      if (!o.project) throw new Error("todavía no hay ningún canal; crea uno primero");
      await o.run(["sync", o.project.config.name]);
      return "Memoria sincronizada a este computador.";

    case "schema":
      await o.run(["schema"]);
      return "Esquema generado.";

    case "set-env": {
      const { shellOverride } = writeEnvKey(paths.root, a.name, a.value);
      if (a.name === "ANTHROPIC_API_KEY") o.refreshClient();
      const v = vaultStatus(paths);
      if (v && a.name === v.tokenEnv && v.needsRestore && !process.env.NODE_TEST_CONTEXT) {
        const r = await restorePrivateVault(paths);
        await o.reload();
        return `Llave guardada y estudio restaurado automáticamente desde ${r.repoSlug} (${r.restored} archivos recuperados: ${r.topics.join(", ") || "configuración lista"}).`;
      }
      return shellOverride
        ? `${a.name} guardada en .env. Ojo: tu sistema ya define ${a.name} en variables de entorno y esa tiene prioridad.`
        : `${a.name} guardada localmente y activa ahora mismo.`;
    }

    case "clear-env": {
      const { shellOverride } = writeEnvKey(paths.root, a.name, null);
      if (a.name === "ANTHROPIC_API_KEY") o.refreshClient();
      return shellOverride
        ? `${a.name} eliminada de .env (tu sistema todavía la define en variables de entorno).`
        : `${a.name} eliminada de este computador.`;
    }

    case "add-idea": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const group = autoCategorize(a.title, a.note, a.group);
      const hasAnyMain = board.items.some(
        (i) => (i.status === "pipeline" || i.status === "filmed") && resolveItemPriority(i, board.items) === "main",
      );
      const defaultPriority = a.priority ?? (a.toPipeline ? (hasAnyMain ? "secondary" : "main") : undefined);
      const maxBoardTs = board.items.reduce((m, i) => Math.max(m, i.touchedAt ?? 0), 0);
      const item = {
        id: slugId(a.title, board.items),
        title: a.title,
        note: a.note,
        group,
        ...(board.shared ? { channels: a.channels ?? [] } : {}),
        ...(a.parentId ? { parentId: a.parentId } : {}),
        status: a.toPipeline ? ("pipeline" as const) : ("seed" as const),
        stage: "idea" as const,
        ...(defaultPriority ? { priority: defaultPriority } : {}),
        dates: {},
        updatedAt: new Date().toISOString().slice(0, 10),
        touchedAt: Math.max(Date.now(), maxBoardTs + 1),
      };
      board.items.unshift(item);
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      return `Idea "${item.title}" guardada en ${group} (agregada a la cola de Dar empujón).`;
    }

    case "update-idea": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const idx = board.items.findIndex((i) => i.id === a.id);
      if (idx < 0) throw new Error("esa idea ya no está en el tablero");
      const prev = board.items[idx]!;
      const nextStage = a.stage ?? prev.stage;
      let nextStatus = a.status ?? prev.status;
      if (a.stage === "published") nextStatus = "published";
      else if (a.stage && a.stage !== "idea" && nextStatus === "seed") nextStatus = "pipeline";
      const nextTitle = a.title ?? prev.title;
      let computedNote: string | undefined = a.note;
      if (computedNote === undefined && a.appendNote && a.appendNote.trim()) {
        const cleanPrev = /^capturada desde el celular$/i.test(prev.note.trim()) ? "" : prev.note.trim();
        const stamp = new Date().toLocaleDateString("es-CO", { month: "short", day: "numeric" });
        computedNote = cleanPrev ? `${cleanPrev}\n\n[Contexto ${stamp}]: ${a.appendNote.trim()}`.slice(0, 2000) : a.appendNote.trim();
      }
      const nextNote = computedNote ?? prev.note;
      const shouldTouch =
        Boolean(a.touch) ||
        Boolean(a.promoteFirst) ||
        computedNote !== undefined ||
        a.dates !== undefined ||
        a.pillars !== undefined ||
        (a.status !== undefined && a.status !== prev.status && a.status !== "seed" && a.status !== "discarded") ||
        (a.stage !== undefined && a.stage !== prev.stage);
      const maxBoardTs = board.items.reduce((m, i) => Math.max(m, i.touchedAt ?? 0), 0);
      const nextTouchTs = Math.max(Date.now(), maxBoardTs + 1);
      // Preserva siempre la prioridad existente salvo que el creador la cambie explícitamente con `a.priority`
      const resolvedPrevPriority =
        prev.status === "pipeline" || prev.status === "filmed" ? resolveItemPriority(prev, board.items) : prev.priority;
      const nextPriority =
        a.priority !== undefined
          ? a.priority
          : resolvedPrevPriority ?? (nextStatus === "pipeline" || nextStatus === "filmed" ? "secondary" : undefined);
      const updatedItem = {
        ...prev,
        ...(a.title !== undefined ? { title: a.title } : {}),
        ...(computedNote !== undefined ? { note: computedNote } : {}),
        ...(a.group !== undefined ? { group: autoCategorize(nextTitle, nextNote, a.group) } : {}),
        ...(a.channels !== undefined ? { channels: a.channels } : {}),
        ...(a.pillars !== undefined ? { pillars: { ...(prev.pillars ?? {}), ...a.pillars } } : {}),
        ...(a.questions !== undefined ? { questions: a.questions } : {}),
        ...(a.needsQuestions !== undefined ? { needsQuestions: a.needsQuestions } : {}),
        status: nextStatus,
        stage: nextStage,
        ...(nextPriority ? { priority: nextPriority } : {}),
        ...(a.dates !== undefined ? { dates: cleanDates({ ...prev.dates, ...a.dates }) } : {}),
        ...(a.nextStep !== undefined ? { nextStep: a.nextStep } : {}),
        ...(a.discardReason !== undefined ? { discardReason: a.discardReason } : {}),
        updatedAt: new Date().toISOString().slice(0, 10),
        ...(shouldTouch ? { touchedAt: nextTouchTs } : {}),
      };
      if (a.promoteFirst) {
        board.items.splice(idx, 1);
        board.items.unshift(updatedItem);
      } else {
        board.items[idx] = updatedItem;
      }
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      const addedContext = Boolean(
        (a.appendNote && a.appendNote.trim().length >= 12) ||
          (a.note !== undefined && a.note.trim().length >= 36 && a.note.trim() !== prev.note.trim()),
      );
      const addedDate = Boolean(
        a.dates &&
          ((a.dates.script && a.dates.script !== prev.dates.script) ||
            (a.dates.shoot && a.dates.shoot !== prev.dates.shoot) ||
            (a.dates.edit && a.dates.edit !== prev.dates.edit) ||
            (a.dates.publish && a.dates.publish !== prev.dates.publish)),
      );
      setPendingMomentum(evaluateIdeaUpdateMomentum(board, prev, updatedItem, { addedContext, addedDate }));
      if (a.priority !== undefined && !shouldTouch) {
        return a.priority === "main"
          ? `"${updatedItem.title}" marcada como Misión Principal (dorada).`
          : `"${updatedItem.title}" marcada como Misión Secundaria (azul).`;
      }
      return a.promoteFirst
        ? `"${updatedItem.title}" subió al primer lugar de la lista.`
        : a.status === "seed" && prev.status !== "seed"
          ? `"${updatedItem.title}" quedó pospuesta en Semillas.`
          : `Actualizado: "${updatedItem.title}".`;
    }

    case "delete-idea": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const found = board.items.find((i) => i.id === a.id);
      if (!found) throw new Error("esa idea ya no está en el tablero");
      board.items = board.items.filter((i) => i.id !== a.id);
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      return `Eliminada: "${found.title}".`;
    }

    case "reorder-idea": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const prevStatus = board.items.find((i) => i.id === a.id)?.status;
      const moved = reorderBoardItem(board, a.id, a.status, a.beforeId, a.priority, Boolean(a.unifiedActive));
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      if (prevStatus === "seed" && (moved.status === "pipeline" || moved.status === "filmed")) {
        setPendingMomentum(evaluatePromotionMomentum(board));
      }
      if (a.status === "discarded") return `Descartada: "${moved.title}".`;
      if (a.status === "seed") return `"${moved.title}" quedó en Semillas.`;
      if (a.unifiedActive) return `Orden actualizado para "${moved.title}".`;
      if (a.priority === "main") return `"${moved.title}" quedó en tus Misiones Principales (doradas).`;
      if (a.priority === "secondary") return `"${moved.title}" quedó en tus Misiones Secundarias (azules).`;
      return `Orden actualizado para "${moved.title}".`;
    }

    case "nudge-idea": {
      requireTopic(a.topic, paths);
      if (a.id) {
        const ok = await nudgeSingleIdea(o, a.topic, a.id);
        return ok ? "Empujón inicial listo en la semilla." : "No se pudo generar el empujón para esa semilla.";
      }
      const n = await nudgeRawSeeds(o, a.topic, 50);
      return n > 0
        ? `Listo: ${n} idea${n === 1 ? "" : "s"} pendiente${n === 1 ? "" : "s"} recibieron su empujón inicial.`
        : "Todas tus ideas actuales ya tienen su empujón inicial.";
    }

    case "set-auto-nudge": {
      requireTopic(a.topic, paths);
      setAutoNudgePref(paths, a.topic, a.enabled);
      scheduleVaultBackup(paths);
      return a.enabled
        ? "Auto-empujón activado: cada idea nueva recibirá 2 líneas cortas de enfoque inicial."
        : "Auto-empujón desactivado: las ideas nuevas quedarán en blanco hasta que tú las trabajes.";
    }

    case "generate-suggestions": {
      requireTopic(a.topic, paths);
      const batch = await suggestIdeasBatch(o, a.topic, {
        focus: a.focus,
        channel: a.channel,
        count: a.count,
      });
      return batch.length > 0
        ? `Listas ${batch.length} sugerencias nuevas en tu casilla de inspiración.`
        : "No se generaron sugerencias nuevas distintas a las que ya tienes.";
    }

    case "accept-suggestion": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const item = acceptBoardSuggestion(board, a.id, { toPipeline: a.toPipeline, channels: a.channels });
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      if (a.toPipeline) setPendingMomentum(evaluatePromotionMomentum(board));
      return a.toPipeline
        ? `"${item.title}" pasó a tu columna En foco.`
        : `"${item.title}" quedó guardada en tus Semillas.`;
    }

    case "dismiss-suggestion": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const removed = dismissBoardSuggestion(board, { id: a.id, clearAll: a.clearAll });
      if (removed > 0) {
        await saveStudio(o, a.topic, board, { skipGCal: true });
      }
      return a.clearAll
        ? "Casilla de sugerencias despejada (no te volveremos a repetir esas ideas)."
        : "Sugerencia descartada (no volverá a repetirse).";
    }

    case "set-cadence": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      board.cadence = { current: a.current, target: a.target, horizon: a.horizon, ...(a.notes ? { notes: a.notes } : {}) };
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      return "Meta de cadencia guardada. El Showrunner la tendrá presente en las próximas sesiones.";
    }

    case "sync-mobile": {
      requireTopic(a.topic, paths);
      const r = await syncAllMobile(o, a.topic);
      if (isGCalReady(paths) && !process.env.NODE_TEST_CONTEXT) {
        await syncGoogleCalendar(o, a.topic).catch(() => {});
      }
      const bits: string[] = [];
      if (r.added > 0) bits.push(`${r.added} idea${r.added === 1 ? "" : "s"} nueva${r.added === 1 ? "" : "s"}`);
      if (r.updatedIdeas > 0) bits.push(`${r.updatedIdeas} ajuste${r.updatedIdeas === 1 ? "" : "s"} de agenda`);
      if (r.steered > 0) bits.push(`${r.steered} instrucción${r.steered === 1 ? "" : "es"} al Showrunner`);
      if (r.bibleNotes > 0) bits.push(`${r.bibleNotes} apunte${r.bibleNotes === 1 ? "" : "s"} agregado${r.bibleNotes === 1 ? "" : "s"} a tu Biblia personal`);
      if (r.agendaPushed) bits.push("calendario enviado al celular");
      return bits.length ? `Sincronizado con el celular: ${bits.join(", ")}.` : "Todo al día entre tu celular y tu PC.";
    }

    case "open-mobile-qr": {
      const file = await createMobileQrPage(o);
      o.open(file);
      return "Abierto el QR de conexión en tu navegador. Escanéalo con la cámara de tu celular.";
    }

    case "apply-curation": {
      requireTopic(a.topic, paths);
      const r = await applyCuration(o, a.topic, a.dismiss);
      if (r.dismissed) return "Propuesta de perfilado descartada. Tus tarjetas quedaron intactas.";
      const parts = [
        `${r.updated} idea${r.updated === 1 ? "" : "s"} perfilada${r.updated === 1 ? "" : "s"}`,
        ...(r.addedBranches ? [`${r.addedBranches} ramificaci${r.addedBranches === 1 ? "ón" : "ones"}`] : []),
        `${r.addedSynergies} sinergia${r.addedSynergies === 1 ? "" : "s"}`,
      ];
      return `Listo: ${parts.join(", ")} aplicadas al banco.`;
    }

    case "save-creator-bible": {
      requireTopic(a.topic, paths);
      await saveCreatorBible(o, a.topic, a.text);
      return "Tu Biblia Personal Viva quedó guardada y sincronizada en todos tus canales.";
    }

    case "append-creator-bible": {
      requireTopic(a.topic, paths);
      await appendCreatorBibleNote(o, a.topic, a.note, "Dictado en estudio");
      return "Recuerdo/contexto agregado a tu Biblia Personal Viva (disponible para el Showrunner y el Guionista).";
    }

    case "update-member": {
      requireTopic(a.topic, paths);
      updateTeamMember(paths, a.topic, a.role, { model: a.model, effort: a.effort, skills: a.skills });
      scheduleVaultBackup(paths);
      return `Ajustes de ${a.role} guardados en ${a.topic}. El equipo se actualizará solo y gratis ($0) al iniciar tu próxima jornada.`;
    }

    case "backup-vault": {
      const r = await backupPrivateVault(paths);
      return r.changed > 0
        ? `Respaldo actualizado en ${r.repoSlug} (${r.changed} archivo${r.changed === 1 ? "" : "s"} nuevo${r.changed === 1 ? "" : "s"} o modificado${r.changed === 1 ? "" : "s"} de ${r.backedUp}).`
        : `Tu respaldo privado en ${r.repoSlug} ya está 100% al día (${r.backedUp} archivos).`;
    }

    case "restore-vault": {
      const r = await restorePrivateVault(paths);
      await o.reload();
      return `Estudio restaurado desde ${r.repoSlug} (${r.restored} archivos recuperados: ${r.topics.join(", ") || "configuración lista"}).`;
    }

    case "gcal-key": {
      const key = saveGCalKey(paths, a.file);
      return `Llave OAuth de "${key.project}" guardada en este PC. Continúa con el Paso 2 para iniciar sesión con Google.`;
    }

    case "gcal-sync": {
      requireTopic(a.topic, paths);
      const r = await syncGoogleCalendar(o, a.topic);
      const bits: string[] = [];
      if (r.pulled > 0) bits.push(`${r.pulled} fecha${r.pulled === 1 ? "" : "s"} traída${r.pulled === 1 ? "" : "s"} desde Google Calendar`);
      if (r.pushed > 0) bits.push(`${r.pushed} hito${r.pushed === 1 ? "" : "s"} enviado${r.pushed === 1 ? "" : "s"}`);
      if (r.removed > 0) bits.push(`${r.removed} limpiado${r.removed === 1 ? "" : "s"}`);
      return bits.length
        ? `Sincronizado con "${r.calendarSummary}": ${bits.join(", ")}.`
        : `"${r.calendarSummary}" está 100% al día con tu pipeline.`;
    }

    case "gcal-disconnect": {
      await disconnectGCal(paths);
      return "Google Calendar desconectado de este PC. El calendario secundario en tu cuenta de Google permanece intacto.";
    }

    case "test-gemini-key": {
      await checkGeminiKey(undefined, fetch, paths);
      return "Google AI Studio conectada y verificada ($0 consumidos).";
    }

    case "generate-sketch": {
      requireTopic(a.topic, paths);
      const r = await generateCoverSketch(o, { topic: a.topic, ideaId: a.id, aspect: a.aspect, prompt: a.prompt });
      return `Boceto visual ${r.aspect} generado y guardado en tu ficha (~$0.03).`;
    }

    case "rename-floor": {
      const r = renameStudioFloor(paths, a.topic, { label: a.label, title: a.title });
      return `Piso actualizado: "${r.label}" (${r.title}).`;
    }

    case "archive-floor": {
      const r = setFloorArchived(paths, a.topic, a.archived);
      return a.archived
        ? `Piso "${r.label}" ocultado del edificio (sus archivos siguen intactos; puedes restaurarlo en Estética › Pisos).`
        : `Piso "${r.label}" restaurado en el edificio.`;
    }

    case "archive-account-teams": {
      const removed = await archiveUnusedTeams(client, paths, a.group, o.sessions);
      scheduleVaultBackup(paths);
      return removed > 0
        ? `${removed} agente${removed === 1 ? "" : "s"} sin uso archivado${removed === 1 ? "" : "s"} en tu cuenta de Anthropic. Tus canales activos siguen intactos.`
        : "No había agentes pendientes por archivar en ese grupo.";
    }

    case "set-budget-limits": {
      const r = updateBudgetLimits(paths, {
        sessionUsd: a.sessionUsd,
        dailyUsd: a.dailyUsd,
        monthlyUsd: a.monthlyUsd,
      });
      scheduleVaultBackup(paths);
      return `Límites actualizados: hasta ${usd(r.sessionUsd)} por jornada, ${usd(r.dailyUsd)} al día y ${usd(r.monthlyUsd)} al mes.`;
    }

    case "youtube-key": {
      const k = saveYouTubeKey(paths, a.file);
      return `Llave OAuth guardada para YouTube (proyecto: ${k.project}). Ahora conecta tu canal en modo solo lectura.`;
    }

    case "youtube-sync": {
      requireTopic(a.topic, paths);
      const r = await syncYouTubeMetricsToMemory(o, a.topic);
      return `Métricas de YouTube leídas (${r.synced} video${r.synced === 1 ? "" : "s"} reciente${r.synced === 1 ? "" : "s"}).`;
    }

    case "youtube-toggle-learn": {
      requireTopic(a.topic, paths);
      await setYouTubeLearnFromViews(o, a.topic, a.enabled);
      return a.enabled
        ? "Activado: antes de cada jornada el equipo leerá las vistas, likes y comentarios de tus videos publicados."
        : "Desactivado: las tablas temporales de métricas de YouTube fueron limpiadas de la memoria del equipo.";
    }

    case "youtube-disconnect": {
      await disconnectYouTube(o);
      return "YouTube desconectado y métricas temporales limpiadas de la memoria del equipo.";
    }

    case "save-master-password": {
      await saveMasterPasswordToVault(paths, a.password);
      return "Contraseña Maestra guardada con cifrado AES-256-GCM en tu bóveda privada de GitHub.";
    }

    case "save-email-recovery": {
      await saveEmailRecoveryToVault(paths, a.appPassword);
      return `Rescate por correo verificado con Google y activado exclusivamente para ${OWNER_RECOVERY_EMAIL}.`;
    }

    case "unlock-remote-session": {
      writeEnvKey(paths.root, "ANTHROPIC_API_KEY", a.anthropicKey);
      writeEnvKey(paths.root, "EVERLOOP_GITHUB_TOKEN", a.githubToken);
      if (a.geminiKey) writeEnvKey(paths.root, "GEMINI_API_KEY", a.geminiKey);
      o.refreshClient();
      if (!process.env.NODE_TEST_CONTEXT) {
        const r = await restorePrivateVault(paths);
        await o.reload();
        return `Sesión iniciada y estudio restaurado desde ${r.repoSlug} (${r.restored} archivos recuperados).`;
      }
      return "Sesión remota desbloqueada.";
    }
  }
}

/** The page may show a session that has ended meanwhile, or another one. */
function running(o: Office, id: string) {
  const s = o.running();
  if (!s || s.id !== id) throw new Error("esa jornada ya no está corriendo");
  return s;
}

async function getReady(o: Office, topic: string, withoutPublishing: boolean): Promise<LoadedProject> {
  if (o.running()) throw new Error("ya hay una jornada en curso y solo puede correr una jornada a la vez. Ciérrala o párala primero; luego podrás retomarla");
  const project = requireTopic(topic, o.paths);
  const { team, publishing } = o.ready(topic);
  if (publishing && !withoutPublishing) throw new Error(publishing);
  await wake(o, topic);
  // Auto-provision silently ($0) whenever an existing team has rule/skill/prompt updates, or on first run of any content channel.
  if (team === "update" || (team === "setup" && project.config.mode === "content")) {
    await provision({ client: o.client, paths: o.paths, project });
    scheduleVaultBackup(o.paths);
  }
  if (!process.env.NODE_TEST_CONTEXT && project.config.mode === "content") {
    await maybeGiveYouTubeNumbersBeforeStart(o, topic).catch(() => {});
  }
  return project;
}

/** Switching to a topic ends its pause. What runs beside the topic needs no switch, so it has to be allowed again. */
async function wake(o: Office, topic: string): Promise<void> {
  const st = readState(o.paths, topic);
  if (o.isBeside(topic) && st.paused && !st.deployment_id) await o.run(["resume", topic]);
}

async function idea(o: Office, id: string) {
  const text = await o.memory(EXPLORATION_TOPIC).read(IDEAS_PATH);
  const found = text === null ? undefined : parseIdeas(text).ideas.find((i) => i.id === id);
  if (!found) throw new Error(`${id} ya no está en la lista`);
  return found;
}

async function repositoryProblem(url: string): Promise<string | null> {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url)) return "la dirección debe verse así: https://github.com/tu-usuario/mi-proyecto";
  const problem = (await checkResultsRepository(url, "main", process.env.EVERLOOP_GITHUB_TOKEN, "EVERLOOP_GITHUB_TOKEN")).find((f) => f.ok === false);
  return problem ? problem.message.replace(/^results repository: /, "") : null;
}

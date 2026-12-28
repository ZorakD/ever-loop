import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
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
import { applyCuration, autoCategorize, cleanDates, createMobileQrPage, PILLAR_IDS, PILLAR_STATES, pushMobileAgenda, readStudio, saveStudio, slugId, STAGES, STATUSES, syncAllMobile } from "./content.ts";
import { EFFORT_LEVELS, MODEL_IDS, skillId } from "../../src/config/schema.ts";
import { ENV_KEYS, writeEnvKey } from "./env.ts";
import { disconnectGCal, isGCalReady, saveGCalKey, syncGoogleCalendar } from "./gcal.ts";
import { updateTeamMember } from "./team.ts";
import { backupPrivateVault, restorePrivateVault, scheduleVaultBackup, vaultStatus } from "./vault.ts";
import type { Office } from "./office.ts";

/**
 * Everything the owner can do from the office. The browser asks for a yes
 * before it sends an action that may spend money, and names the amount. The
 * limits themselves are checked here, by the same functions the CLI uses.
 */

const text = (max: number) => z.string().trim().max(max);
const name = z.string().regex(/^[a-z][a-z0-9-]{1,47}$/, "use lowercase letters, digits and dashes, starting with a letter");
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
  z.object({ action: z.literal("start"), topic: name, note, ...spend }),
  z.object({ action: z.literal("continue"), session: z.string(), wrapUp: z.boolean(), note, usd: spend.usd, overDaily: spend.overDaily }),
  z.object({ action: z.literal("answer"), build: name, kind: z.enum(["approve", "change", "more"]), note, ...spend }),
  z.object({ action: z.literal("new-build"), name, goal: text(20_000).min(20, "please say a little more, in a sentence or two"), repository: z.string().optional(), askFirst: z.boolean() }),
  z.object({ action: z.literal("update-team"), topic: name }),
  z.object({ action: z.literal("mark-idea"), id: z.string(), verdict: z.enum(["more", "no"]).nullable(), note }),
  z.object({ action: z.literal("idea-to-topic"), id: z.string() }),
  z.object({ action: z.literal("new-topic"), name, goal: text(4000).min(20, "please say a little more, in a sentence or two") }),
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
  z.object({ action: z.literal("set-env"), name: z.enum(ENV_KEYS), value: z.string().trim().min(1, "enter a value first").max(2000) }),
  z.object({ action: z.literal("clear-env"), name: z.enum(ENV_KEYS) }),
  z.object({ action: z.literal("add-idea"), topic: name, title: text(200).min(2, "escribe un título primero"), note: text(2000).default(""), group: text(80).default(""), channels: z.array(name).max(4).optional(), parentId: z.string().max(64).optional(), toPipeline: z.boolean().default(false) }),
  z.object({
    action: z.literal("update-idea"),
    topic: name,
    id: z.string().min(1),
    title: text(200).min(2).optional(),
    note: text(2000).optional(),
    group: text(80).optional(),
    channels: z.array(name).max(4).optional(),
    pillars: pillarsSchema,
    questions: z.array(text(300)).max(8).optional(),
    status: z.enum(STATUSES).optional(),
    stage: z.enum(STAGES).optional(),
    dates: datesSchema,
    nextStep: text(400).optional(),
    discardReason: text(400).optional(),
  }),
  z.object({ action: z.literal("delete-idea"), topic: name, id: z.string().min(1) }),
  z.object({ action: z.literal("set-cadence"), topic: name, current: text(120).min(1), target: text(120).min(1), horizon: text(120).min(1), notes: text(500).optional() }),
  z.object({ action: z.literal("sync-mobile"), topic: name }),
  z.object({ action: z.literal("open-mobile-qr") }),
  z.object({ action: z.literal("apply-curation"), topic: name, dismiss: z.boolean().default(false) }),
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
]);

export type Action = z.input<typeof actionSchema>;

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Do it, and say in a sentence what happened. */
export async function act(o: Office, a: z.output<typeof actionSchema>): Promise<string> {
  const { client, paths } = o;
  switch (a.action) {
    case "tell":
      await messageSession(client, running(o, a.session).id, a.text, { now: a.now });
      return a.now ? "Sent. The team was interrupted to read it." : "Sent. The manager reads it at its next step.";

    case "raise": {
      const s = running(o, a.session);
      const r = await raiseCap({ client, paths, project: requireTopic(s.topic!, paths), sessionId: s.id, addUsd: a.usd, note: a.note || undefined, ignoreDaily: a.overDaily });
      return `The session may now spend up to ${usd(r.capUsd)}.`;
    }

    case "wrap-up": {
      const r = await wrapUpRunning({ client, paths, sessionId: running(o, a.session).id });
      return `The team was asked to finish. The session's cap is now ${usd(r.capUsd)}.`;
    }

    case "stop":
      await stopSession(client, running(o, a.session).id);
      return "The team was told to stop. That can take a moment.";

    case "start": {
      const project = await getReady(o, a.topic, a.withoutPublishing);
      await startSession({ client, paths, project, note: a.note || undefined, resultsToken: resultsToken(project), capUsd: a.usd, ignoreDaily: a.overDaily });
      return "Started. It runs in Anthropic's cloud, so you can close this page at any time.";
    }

    case "continue": {
      const s = o.sessions.find((x) => x.id === a.session);
      if (!s?.topic) throw new Error("that session is not one of EverLoop's recent sessions");
      if (!o.isBeside(s.topic) && s.topic !== activeTopic(paths)) await o.run(["topic", "switch", s.topic, "--yes"]);
      else await wake(o, s.topic);
      const addUsd = a.wrapUp ? WRAP_UP_USD : a.usd;
      await continueSession({ client, paths, project: requireTopic(s.topic, paths), sessionId: s.id, addUsd, wrapUp: a.wrapUp, note: a.note || undefined, ignoreDaily: a.overDaily });
      return `The session is running again, with up to ${usd(addUsd)} more.`;
    }

    case "answer": {
      const project = await getReady(o, a.build, a.withoutPublishing);
      if (a.kind === "change" && !a.note) throw new Error("say what should change");
      await answerBuild({ client, paths, project, kind: a.kind, note: a.note || undefined, usd: a.usd, resultsToken: resultsToken(project), ignoreDaily: a.overDaily });
      return `The team is at work, for up to ${usd(a.usd)}. You can close this page at any time.`;
    }

    case "new-build": {
      const problem = nameProblem(paths, a.name) ?? (a.repository ? await repositoryProblem(a.repository) : null);
      if (problem) throw new Error(problem);
      createBuild(paths, { name: a.name, goal: a.goal, repository: a.repository || undefined, askFirst: a.askFirst });
      return `${a.name} is saved. Nothing has started yet.`;
    }

    case "update-team":
      await o.run(["provision", a.topic]);
      if (o.teamNeeds(requireTopic(a.topic, paths))) throw new Error("the team is still not up to date");
      scheduleVaultBackup(paths);
      return "The team is up to date.";

    case "mark-idea": {
      const mark = await markIdea(o.memory(EXPLORATION_TOPIC), await idea(o, a.id), a.verdict, a.note);
      return mark ? "Saved. The next exploring session reads it first." : "Your mark is removed.";
    }

    case "idea-to-topic": {
      const { slug } = await idea(o, a.id);
      await o.run(["topic", "new", "--from", a.id]);
      return `The topic ${slug} is created. Switch to it when you want the team to work on it.`;
    }

    case "new-topic":
      await o.run(["topic", "new", a.name, "--goal", a.goal]);
      scheduleVaultBackup(paths);
      return `The topic ${a.name} is created. Switch to it when you want the team to work on it.`;

    case "switch-topic": {
      const before = activeTopic(paths);
      await o.run(["topic", "switch", a.topic, "--yes"]);
      scheduleVaultBackup(paths);
      return `The topic is now ${a.topic}.${before && before !== a.topic ? ` ${before} is paused and keeps everything it learned.` : ""}`;
    }

    case "steer": {
      const direction = addDirection(requireTopic(a.topic, paths).dir, a.text);
      if (readState(paths, a.topic).memory_store_id) await o.memory(a.topic).write(DIRECTION_PATH, direction);
      scheduleVaultBackup(paths);
      return "Saved. It applies from the next session on, until you change it.";
    }

    case "add-rule":
      addRule(paths, a.role, a.text);
      scheduleVaultBackup(paths);
      return "Added. Every team gets it before its next session.";

    case "remove-rule": {
      // The file may have been edited since the list was shown.
      if (listRules(paths, a.role)[a.index] !== a.rule) throw new Error("the rules changed meanwhile, so nothing was removed. Look at the list again");
      const removed = removeRule(paths, a.role, a.index);
      scheduleVaultBackup(paths);
      return `Removed: ${removed}`;
    }

    case "open-rules": {
      const file = ensureRules(paths, a.role);
      o.open(file);
      return `Opened ${file}`;
    }

    case "open-build-files": {
      const folder = filesDir(requireTopic(a.build, paths).dir);
      mkdirSync(folder, { recursive: true });
      o.open(folder);
      return `Put them into ${folder}. The team gets them in a new session.`;
    }

    case "preview":
      await o.makePreview(a.build);
      return "Vercel is building the preview. That takes a minute or two.";

    case "open-preview":
      await o.openPreview(a.build);
      return "Anyone who has the link can open it now.";

    case "open-results":
      for (const s of o.sessions.filter((x) => x.topic === a.topic)) {
        if (!(await downloadOutputs(client, paths, a.topic, s.id)).length) continue;
        const folder = join(projectStateDir(paths, a.topic), "sessions", s.id, "outputs");
        o.open(folder);
        return `Opened ${folder}`;
      }
      return "The team has not made any pictures or files yet.";

    case "schedule-on":
      if (!requireTopic(a.topic, paths).config.schedule.enabled) {
        throw new Error(`automatic sessions are switched off in topics/${a.topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file`);
      }
      return o.run(["schedule", a.topic, "--apply", "--yes"]);

    case "pause":
      await o.run([a.paused ? "pause" : "resume", a.topic]);
      return a.paused ? `${a.topic} is paused: no new sessions until you resume it. A session that is running goes on.` : `${a.topic} can start sessions again.`;

    case "sync":
      if (!o.project) throw new Error("there is no topic yet; create one first");
      return o.run(["sync", o.project.config.name]);

    case "schema":
      return o.run(["schema"]);

    case "set-env": {
      const { shellOverride } = writeEnvKey(paths.root, a.name, a.value);
      if (a.name === "ANTHROPIC_API_KEY") o.refreshClient();
      const v = vaultStatus(paths);
      if (v && a.name === v.tokenEnv && v.needsRestore && !process.env.NODE_TEST_CONTEXT) {
        const r = await restorePrivateVault(paths);
        await o.reload();
        return `Token guardado y estudio restaurado automáticamente desde ${r.repoSlug} (${r.restored} archivos recuperados: ${r.topics.join(", ") || "configuración lista"}).`;
      }
      return shellOverride
        ? `Saved ${a.name} to .env. Note: your shell already sets ${a.name}, which takes precedence until you unset it.`
        : `Saved ${a.name} to .env. It is active now.`;
    }

    case "clear-env": {
      const { shellOverride } = writeEnvKey(paths.root, a.name, null);
      if (a.name === "ANTHROPIC_API_KEY") o.refreshClient();
      return shellOverride
        ? `Removed ${a.name} from .env. Note: your shell still sets ${a.name}.`
        : `Removed ${a.name} from .env.`;
    }

    case "add-idea": {
      requireTopic(a.topic, paths);
      const board = readStudio(paths, a.topic);
      const group = autoCategorize(a.title, a.note, a.group);
      const item = {
        id: slugId(a.title, board.items),
        title: a.title,
        note: a.note,
        group,
        ...(board.shared ? { channels: a.channels ?? [] } : {}),
        ...(a.parentId ? { parentId: a.parentId } : {}),
        status: a.toPipeline ? ("pipeline" as const) : ("seed" as const),
        stage: "idea" as const,
        dates: {},
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      board.items.unshift(item);
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      return `Idea "${item.title}" guardada en ${group}.`;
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
      const nextNote = a.note ?? prev.note;
      board.items[idx] = {
        ...prev,
        ...(a.title !== undefined ? { title: a.title } : {}),
        ...(a.note !== undefined ? { note: a.note } : {}),
        ...(a.group !== undefined ? { group: autoCategorize(nextTitle, nextNote, a.group) } : {}),
        ...(a.channels !== undefined ? { channels: a.channels } : {}),
        ...(a.pillars !== undefined ? { pillars: { ...(prev.pillars ?? {}), ...a.pillars } } : {}),
        ...(a.questions !== undefined ? { questions: a.questions } : {}),
        status: nextStatus,
        stage: nextStage,
        ...(a.dates !== undefined ? { dates: cleanDates({ ...prev.dates, ...a.dates }) } : {}),
        ...(a.nextStep !== undefined ? { nextStep: a.nextStep } : {}),
        ...(a.discardReason !== undefined ? { discardReason: a.discardReason } : {}),
        updatedAt: new Date().toISOString().slice(0, 10),
      };
      await saveStudio(o, a.topic, board);
      void pushMobileAgenda(o, a.topic).catch(() => {});
      return `Actualizado: "${board.items[idx]!.title}".`;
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

    case "update-member": {
      requireTopic(a.topic, paths);
      updateTeamMember(paths, a.topic, a.role, { model: a.model, effort: a.effort, skills: a.skills });
      scheduleVaultBackup(paths);
      return `Ajustes de ${a.role} guardados en ${a.topic}. Dale a "Configurar o actualizar el equipo" (gratis) antes de la próxima sesión.`;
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
  }
}

/** The page may show a session that has ended meanwhile, or another one. */
function running(o: Office, id: string) {
  const s = o.running();
  if (!s || s.id !== id) throw new Error("that session is not running any more");
  return s;
}

async function getReady(o: Office, topic: string, withoutPublishing: boolean): Promise<LoadedProject> {
  if (o.running()) throw new Error("a session is running, and only one can run at a time. Wrap it up or stop it first; you can continue it later");
  const project = requireTopic(topic, o.paths);
  const { publishing } = o.ready(topic);
  if (publishing && !withoutPublishing) throw new Error(publishing);
  await wake(o, topic);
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
  if (!found) throw new Error(`${id} is not on the list any more`);
  return found;
}

async function repositoryProblem(url: string): Promise<string | null> {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url)) return "the address should look like https://github.com/you/bakery-site";
  const problem = (await checkResultsRepository(url, "main", process.env.EVERLOOP_GITHUB_TOKEN, "EVERLOOP_GITHUB_TOKEN")).find((f) => f.ok === false);
  return problem ? problem.message.replace(/^results repository: /, "") : null;
}

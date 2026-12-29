import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { describeApiError, sessionUrl } from "../../src/anthropic/client.ts";
import { staleResources } from "../../src/anthropic/provision.ts";
import { memberSettings, teamRoles } from "../../src/anthropic/resources.ts";
import { Seats } from "../../src/anthropic/seats.ts";
import { canContinue, downloadOutputs, isActive, scheduleReservation } from "../../src/anthropic/sessions.ts";
import { listLabSessions, readExternalSpend, summarizeSpend, type SessionSpend } from "../../src/budget/ledger.ts";
import { approvalOf } from "../../src/builds.ts";
import { previewOptions, resetClient, resultsToken, writeBrief } from "../../src/cli/commands.ts";
import { Activity, agentName, SESSION_EVENTS, THREAD_EVENTS } from "../../src/cli/live/activity.ts";
import { inShort } from "../../src/cli/live/app.ts";
import { COMMANDS, parseArgv } from "../../src/cli/main.ts";
import { inMenu, MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { clean, firstLine } from "../../src/cli/live/text.ts";
import { moneyLastsMs } from "../../src/cli/live/view.ts";
import { capture } from "../../src/cli/ui.ts";
import { listBuilds, listProjects, listTopics, loadProject, type LoadedProject } from "../../src/config/load.ts";
import { RemoteMemoryBackend } from "../../src/memory/backend.ts";
import { isBuild, projectStateDir, type Paths } from "../../src/paths.ts";
import { makePreview, openToAnyone, readPreview, VERCEL_KEY, VERCEL_KEY_PAGE } from "../../src/previews.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, EXPLORATION_TOPIC } from "../../src/topics.ts";
import { computeActiveQuest, syncDeliverablesFromMemory } from "./content.ts";
import { Screens } from "./screens.ts";
import { restorePrivateVault, vaultStatus } from "./vault.ts";
import type { FeedItem, Money, OfficeState, Person, PreviewInfo, Ready, Role, SessionInfo, SessionRow, Story } from "./types.ts";

/**
 * What the team is doing, for the browser. It reads the same things at the same
 * pace as the live screen of the CLI, and only while a browser asks for them.
 */

const SESSION_EVERY_MS = 3_000;
const OVERVIEW_EVERY_MS = 30_000;
/** Finished sessions kept to watch again. Each can hold a hundred megabytes of pictures. */
const MAX_STORIES = 3;

type Thread = Anthropic.Beta.Sessions.BetaManagedAgentsSessionThread;

export interface OfficeOptions {
  client: Anthropic;
  /** Build a fresh Anthropic client after credentials change in .env. */
  createClient?(): Anthropic;
  paths: Paths;
  /** Run a command of the CLI. Default: the real one. Throws when it fails. */
  command?(argv: string[]): Promise<void>;
  /** Show a folder or file on this computer. */
  openPath(path: string): void;
}

/** One session, with everything read of it so far. */
class Recording {
  spend: SessionSpend;
  readonly activity: Activity;
  threads: Thread[] = [];
  readonly feed: FeedItem[] = [];
  readonly screens = new Screens();
  readonly #known = new Set<string>();
  /** Per team member: where its list of steps continues, and when it was read up to there. */
  readonly #steps = new Map<string, { page: string | null; readAt: string }>();
  #loadingSteps: Promise<boolean> | null = null;
  loadedAt = 0;

  constructor(spend: SessionSpend, config: LoadedProject["config"] | null = null) {
    this.spend = spend;
    this.activity = new Activity(new Seats(config));
  }

  async load(client: Anthropic): Promise<void> {
    const { id } = this.spend;
    const since = this.activity.since();
    const [session, threads, events] = await Promise.all([
      client.beta.sessions.retrieve(id),
      Array.fromAsync(client.beta.sessions.threads.list(id)),
      Array.fromAsync(client.beta.sessions.events.list(id, { types: SESSION_EVENTS, ...(since ? { "created_at[gte]": since } : {}) })),
    ]);
    this.activity.add(events);
    this.threads = threads.toSorted((a, b) => a.created_at.localeCompare(b.created_at));
    this.spend = {
      ...this.spend,
      status: session.status,
      listCostUsd: session.usage?.list_cost ? Number(session.usage.list_cost.amount) / 100 : this.spend.listCostUsd,
      activeSeconds: session.usage?.active_seconds ?? this.spend.activeSeconds,
      budgetUsd: session.budget ? Number(session.budget.max_list_cost.amount) / 100 : null,
    };
    this.#collect();
    this.loadedAt = Date.now();
  }

  /**
   * The steps of everyone. Reading goes on from the last page, because these
   * lists are long. The manager's steps are in the session's own list too, but
   * without what came of them. False if something could not be loaded.
   */
  loadSteps(client: Anthropic): Promise<boolean> {
    this.#loadingSteps ??= Promise.all(
      this.threads
        .filter((t) => t.status !== "idle" || t.updated_at !== this.#steps.get(t.id)?.readAt)
        .map(async (t) => {
          const who = (at: string) => (t.parent_thread_id ? this.activity.name(t.id, agentName(t), at) : "Manager");
          who(t.created_at);
          let page = this.#steps.get(t.id)?.page ?? null;
          const limit = page ? 10 : 100;
          for (;;) {
            const r = await client.beta.sessions.threads.events.list(t.id, { session_id: this.spend.id, limit, ...(page ? { page } : {}) });
            if (t.parent_thread_id) this.activity.add(r.data.filter((e) => THREAD_EVENTS.has(e.type)), t.id);
            this.screens.add(r.data, t.id, who);
            if (!r.next_page) break;
            page = r.next_page;
          }
          this.#steps.set(t.id, { page, readAt: t.updated_at });
        }),
    ).then(() => (this.#collect(), true), () => false).finally(() => (this.#loadingSteps = null));
    return this.#loadingSteps;
  }

  /** Number what is new, in the order it became known. */
  #collect(): void {
    const headlines = new Map(this.activity.updates.map((u) => [u.id, u.headline]));
    for (const e of this.activity.log) {
      if (this.#known.has(e.id)) continue;
      this.#known.add(e.id);
      const headline = headlines.get(e.id);
      this.feed.push({
        seq: this.feed.length + 1,
        id: e.id,
        at: e.at,
        who: e.who,
        ...(e.to ? { to: e.to } : {}),
        text: e.step ? clean(e.text).replace(/\s+/g, " ") : clean(e.text),
        ...(e.step ? { step: true } : {}),
        ...(headline ? { headline } : {}),
      });
    }
  }

  get running(): boolean {
    return isActive(this.spend);
  }

  people(): Person[] {
    return this.activity.members(this.threads, this.running).map(({ agentName: _agentName, ...m }) => ({
      ...m,
      role: roleOf(m.name),
    }));
  }

  get ending(): string {
    switch (this.activity.stopReason) {
      case "end_turn":
        return this.activity.log.findLast((e) => !e.step && e.who !== "Session")?.text === "stopped the team"
          ? "Jornada detenida por ti"
          : "Última jornada completada";
      case "budget_reached":
        return "Alcanzó el tope de presupuesto";
      case "terminated":
        return "Detenida por error de plataforma";
      case "requires_action":
        return "Esperando tu confirmación";
      default:
        return "Jornada finalizada";
    }
  }
}

export class Office {
  client: Anthropic;
  readonly paths: Paths;
  readonly #o: OfficeOptions;
  sessions: SessionSpend[] = [];
  /** What it is about: what the running session belongs to, else the active topic. */
  project: LoadedProject | null = null;
  /** The active research topic. */
  topic: LoadedProject | null = null;
  #shown: Recording | null = null;
  /** Finished sessions that were watched again. They do not change. */
  readonly #stories = new Map<string, Promise<Recording>>();
  /** Builds that are on their way to Vercel. */
  readonly #uploading = new Map<string, Promise<void>>();
  #attention: string | null = null;
  #problem: string | null = null;
  #overviewAt = 0;
  #autoRestoreAttempted = false;
  #snapshotAt = 0;
  #snapshot: {
    hud: ReturnType<typeof computeActiveQuest>;
    vault: ReturnType<typeof vaultStatus>;
    waiting: string[];
    canContinue: boolean;
    money: Money | null;
  } | null = null;
  #refreshing: Promise<void> | null = null;
  #commands: Promise<unknown> = Promise.resolve();

  constructor(options: OfficeOptions) {
    this.#o = options;
    this.client = options.client;
    this.paths = options.paths;
  }

  // -------------------------------------------------------------------------
  // Reading

  /** Everything the browser shows, with what is new in the feed since `after`. */
  async state(after: { session: string | null; seq: number; screens: number }): Promise<OfficeState> {
    const refreshed = this.#refresh();
    if (!this.#overviewAt) await refreshed; // later, the numbers of a moment ago will do
    const shown = this.#shown;
    const same = shown !== null && after.session === shown.spend.id;
    const topic = this.topic?.config;
    const now = Date.now();
    if (!this.#snapshot || now - this.#snapshotAt >= 10_000) {
      const knownProjects = listProjects(this.paths);
      this.#snapshot = {
        hud: topic ? computeActiveQuest(this.paths, topic.name) : null,
        vault: vaultStatus(this.paths),
        waiting: listBuilds(this.paths).filter((name) => this.planWaits(name)),
        canContinue: this.sessions.some((s) => s.topic !== null && knownProjects.includes(s.topic) && canContinue(s)),
        money: this.money(),
      };
      this.#snapshotAt = now;
    }
    const { hud, vault, waiting, canContinue: mayCont, money } = this.#snapshot;
    return {
      timeZone: this.timeZone,
      topic: topic ? { name: topic.name, title: topic.title, paused: Boolean(readState(this.paths, topic.name).paused) } : null,
      session: shown?.threads.length ? this.#info(shown) : null,
      feed: shown?.threads.length ? shown.feed.slice(same ? after.seq : 0) : [],
      screens: shown?.threads.length ? shown.screens.items.slice(same ? after.screens : 0) : [],
      team: this.#team(),
      money,
      attention: this.#attention,
      waiting,
      canContinue: mayCont,
      publishes: Boolean(this.project?.config.results_repository),
      problem: this.#problem,
      vault,
      ...(hud ? { channels: hud.channels, quest: hud.quest, quests: hud.quests, questStats: hud.questStats } : {}),
    };
  }

  /** Load again at once, after something was changed. */
  async reload(localOnly = false): Promise<void> {
    this.#snapshot = null;
    await this.#refreshing;
    if (localOnly && this.#overviewAt > 0) {
      await this.#loadOverview(false);
      if (this.#shown && !this.#shown.loadedAt) await this.#refresh();
      return;
    }
    this.#overviewAt = 0;
    if (this.#shown) this.#shown.loadedAt = 0;
    await this.#refresh();
  }

  /** Rebuild the Anthropic SDK client after API credentials change. */
  refreshClient(): void {
    resetClient();
    if (this.#o.createClient) this.client = this.#o.createClient();
    this.#snapshot = null;
    this.#overviewAt = 0;
    if (this.#shown) this.#shown.loadedAt = 0;
  }

  #refresh(): Promise<void> {
    this.#refreshing ??= (async () => {
      try {
        if (Date.now() - this.#overviewAt >= OVERVIEW_EVERY_MS) await this.#loadOverview();
        const shown = this.#shown;
        if (shown && (!shown.loadedAt || (shown.running && Date.now() - shown.loadedAt >= SESSION_EVERY_MS))) {
          const wasRunning = shown.loadedAt > 0 && shown.running;
          await shown.load(this.client);
          this.sessions = this.sessions.map((s) => (s.id === shown.spend.id ? shown.spend : s));
          const steps = shown.loadSteps(this.client);
          if (!shown.running) {
            if (!(await steps)) shown.loadedAt = 0; // else nothing would ask for them again
            if (wasRunning) {
              this.#overviewAt = 0;
              void downloadOutputs(this.client, this.paths, shown.spend.topic!, shown.spend.id).catch(() => {});
            }
          }
        }
        this.#problem = null;
      } catch (e) {
        this.#problem = `No se pudo conectar con Anthropic: ${describeApiError(e)}. Reintentando.`;
      }
      // Not in a `finally` inside: with nothing to load that would run before the assignment above.
    })().finally(() => (this.#refreshing = null));
    return this.#refreshing;
  }

  /** Topic, spending, and which session to show: the running one, else the latest. The same choice as in the CLI. */
  async #loadOverview(fetchSessions = true): Promise<void> {
    const { paths } = this;
    const vaultBefore = vaultStatus(paths);
    if (vaultBefore?.needsRestore && vaultBefore.hasToken && !this.#autoRestoreAttempted && !process.env.NODE_TEST_CONTEXT) {
      this.#autoRestoreAttempted = true;
      await restorePrivateVault(paths).catch(() => {});
    }
    const name = activeTopic(paths) ?? listTopics(paths).find((t) => t !== EXPLORATION_TOPIC) ?? listBuilds(paths)[0];
    if (!name) {
      this.project = null;
      this.topic = null;
      const v = vaultStatus(paths);
      this.#attention = v?.needsRestore
        ? v.hasToken
          ? `Instalación limpia detectada: restaura tu estudio desde tu repositorio privado (${v.repoSlug}) en 1 clic.`
          : `Instalación limpia detectada: conecta tu token de GitHub para restaurar automáticamente tus canales, banco de ideas, reglas y Biblia desde ${v.repoSlug}.`
        : "Todavía no hay ningún canal configurado. Crea uno en «Canales › Crear nuevo canal».";
      this.#overviewAt = Date.now();
      return;
    }
    if (fetchSessions || !this.#overviewAt) this.sessions = await listLabSessions(this.client, paths);
    const known = this.sessions.filter((s) => s.topic && listProjects(paths).includes(s.topic));
    const running = known.find(isActive);
    this.project = loadProject(paths, running?.topic ?? name);
    this.topic = this.isBeside(name) ? null : loadProject(paths, name);
    const next = running ?? known.find((s) => s.topic === name || this.isBeside(s.topic!)) ?? null;
    if (next?.id !== this.#shown?.spend.id) {
      let nextCfg: LoadedProject["config"] | null = null;
      if (next?.topic) {
        try {
          nextCfg = loadProject(paths, next.topic).config;
        } catch {}
      }
      this.#shown = next && new Recording(next, nextCfg);
    } else if (next && this.#shown && next.status !== this.#shown.spend.status) this.#shown.loadedAt = 0;

    const topic = this.project.config.name;
    if (!running && !process.env.NODE_TEST_CONTEXT && this.project.config.mode === "content") {
      void syncDeliverablesFromMemory(this, topic)
        .then((updated) => {
          if (updated) this.#snapshot = null;
        })
        .catch(() => {});
    }
    const needs = running ? null : this.teamNeeds(this.project);
    const errors = this.project.findings.filter((f) => f.severity === "error");
    this.#attention = errors.length
      ? `${this.project.file} tiene problemas: ${errors.map((f) => f.message).join("; ")}`
      : needs === "setup"
        ? "El equipo de este canal aún no está creado en tu cuenta de Anthropic. Crearlo es gratis ($0) al iniciar tu primera jornada."
        : needs === "update"
          ? "Cambiaron ajustes, reglas o instrucciones. El equipo se actualizará gratis ($0) al iniciar la próxima jornada."
          : !running && readState(paths, topic).paused
            ? "Este canal está en pausa. Puedes reanudarlo en Equipo y ajustes."
            : null;
    this.#overviewAt = Date.now();
  }

  #info(r: Recording): SessionInfo {
    const { spend } = r;
    const workedMs = r.activity.workedMs(Date.now());
    let project: LoadedProject | null = null;
    try {
      project = loadProject(this.paths, spend.topic!);
    } catch {
      // Its settings have a problem; the session can still be watched.
    }
    return {
      id: spend.id,
      topic: spend.topic!,
      title: project?.config.title ?? spend.topic!,
      mode: project?.config.mode ?? "research",
      running: r.running,
      createdAt: spend.createdAt,
      workedMs,
      costUsd: spend.listCostUsd,
      capUsd: spend.budgetUsd,
      lastsMs: r.running ? moneyLastsMs({ costUsd: spend.listCostUsd, capUsd: spend.budgetUsd, workedMs }) : null,
      ending: r.running ? "" : r.ending,
      url: sessionUrl(spend.id),
      people: r.people(),
    };
  }

  /** A session from its beginning, to watch it again. */
  async story(id: string): Promise<Story> {
    const r = await this.#recording(id);
    return { session: this.#info(r), feed: r.feed, screens: r.screens.items };
  }

  /** What was on the computers in a session. */
  async screens(id: string): Promise<Screens> {
    return (await this.#recording(id)).screens;
  }

  async #recording(id: string): Promise<Recording> {
    if (this.#shown?.spend.id === id) return this.#shown;
    const known = this.#stories.get(id);
    if (known) return known;
    const spend = this.sessions.find((s) => s.id === id && s.topic);
    if (!spend) throw new Error("esa jornada no está entre las jornadas recientes de EverLoop");
    const loading = (async () => {
      let cfg: LoadedProject["config"] | null = null;
      if (spend.topic) {
        try {
          cfg = loadProject(this.paths, spend.topic).config;
        } catch {}
      }
      const r = new Recording(spend, cfg);
      await r.load(this.client);
      if (!(await r.loadSteps(this.client))) throw new Error("no se pudo cargar la jornada completa. Intenta de nuevo");
      return r;
    })();
    this.#stories.set(id, loading);
    for (const oldest of [...this.#stories.keys()].slice(0, -MAX_STORIES)) this.#stories.delete(oldest);
    try {
      const r = await loading;
      if (r.running) this.#stories.delete(id); // it still changes
      return r;
    } catch (e) {
      this.#stories.delete(id);
      throw e;
    }
  }

  // -------------------------------------------------------------------------
  // Previews of builds

  /** Send what the team published last to Vercel. Asking twice sends it once. */
  makePreview(build: string): Promise<void> {
    const now = this.#uploading.get(build) ?? makePreview(previewOptions(this.paths, loadProject(this.paths, build))).finally(() => this.#uploading.delete(build));
    this.#uploading.set(build, now);
    return now;
  }

  openPreview(build: string): Promise<void> {
    return openToAnyone(previewOptions(this.paths, loadProject(this.paths, build)));
  }

  async preview(build: string): Promise<PreviewInfo> {
    const o = previewOptions(this.paths, loadProject(this.paths, build));
    const about = { key: Boolean(o.vercelToken), keyPage: VERCEL_KEY_PAGE, keyName: VERCEL_KEY };
    if (!about.key || this.#uploading.has(build)) return { ...about, state: about.key ? "uploading" : "none", url: null, details: null, madeAt: null, problem: null, outdated: false, open: null };
    return { ...about, ...(await readPreview(o)) };
  }

  #team(): OfficeState["team"] {
    if (!this.project) return [];
    const c = this.project.config;
    return [
      { role: "manager", name: "Manager" },
      ...teamRoles(c).flatMap((role) => Array.from({ length: memberSettings(c, role).count }, (_, i) => ({ role, name: i ? `${capitalized(role)} ${i + 1}` : capitalized(role) }))),
    ];
  }

  // -------------------------------------------------------------------------
  // Facts that the actions need too

  get timeZone(): string {
    return this.project?.config.schedule.timezone ?? "UTC";
  }

  money(): Money | null {
    if (!this.project || !this.#overviewAt) return null;
    const { name, budget, schedule } = this.project.config;
    const spend = summarizeSpend(this.sessions, readExternalSpend(this.paths, name), schedule.timezone);
    const reserved = scheduleReservation(this.paths);
    return {
      todayUsd: spend.todayUsd,
      dailyUsd: budget.daily_usd,
      monthUsd: spend.monthUsd,
      monthlyUsd: budget.monthly_usd,
      leftTodayUsd: budget.daily_usd - spend.todayUsd - reserved.todayUsd,
      leftMonthUsd: budget.monthly_usd - spend.monthUsd - reserved.monthUsd,
      sessionUsd: budget.session_usd,
    };
  }

  /** The session that is running now. */
  running(): SessionSpend | null {
    return this.sessions.find(isActive) ?? null;
  }

  /** Exploring and builds are used beside the active topic, without switching to them. */
  isBeside(topic: string): boolean {
    return topic === EXPLORATION_TOPIC || isBuild(this.paths, topic);
  }

  teamNeeds(project: LoadedProject): Ready["team"] {
    if (!readState(this.paths, project.config.name).agent_id) return "setup";
    return staleResources(this.paths, project).length ? "update" : null;
  }

  ready(topic: string): Ready {
    const project = loadProject(this.paths, topic);
    const repo = project.config.results_repository;
    const st = readState(this.paths, topic);
    return {
      team: this.teamNeeds(project),
      running: this.running() !== null,
      publishing: repo && !resultsToken(project) ? `Falta ${repo.token_env} en Llaves y tokens, así que el equipo no podrá publicar en ${repo.url}.` : null,
      scheduledUsd: st.paused && st.deployment_id && st.schedule ? st.schedule.session_usd : null,
    };
  }

  /** How far the team may go with a build. Settings that cannot be read count as "do not go on". */
  approval(name: string): ReturnType<typeof approvalOf> {
    try {
      return approvalOf(loadProject(this.paths, name));
    } catch {
      return "needed";
    }
  }

  /** Whether the team planned a build and stopped, so that the owner has to answer. */
  planWaits(name: string): boolean {
    const last = this.sessions.find((s) => s.topic === name);
    return last !== undefined && !isActive(last) && this.approval(name) === "needed";
  }

  memory(topic: string): RemoteMemoryBackend {
    const store = readState(this.paths, topic).memory_store_id;
    if (!store) throw new Error(`el equipo de ${topic} todavía no está creado en Anthropic, así que aún no tiene memoria en la nube`);
    return new RemoteMemoryBackend(this.client, store);
  }

  #mayContinue(s: SessionSpend, known = listProjects(this.paths)): boolean {
    return s.topic !== null && known.includes(s.topic) && canContinue(s);
  }

  rows(): SessionRow[] {
    const known = listProjects(this.paths);
    return this.sessions
      .filter((s) => s.topic && known.includes(s.topic))
      .map((s) => {
        const file = join(projectStateDir(this.paths, s.topic!), "sessions", s.id, "brief.md");
        const summary = existsSync(file) ? inShort(readFileSync(file, "utf8")) : null;
        return { id: s.id, topic: s.topic!, createdAt: s.createdAt, running: isActive(s), costUsd: s.listCostUsd, summary: summary && firstLine(summary), canContinue: this.#mayContinue(s, known) };
      });
  }

  async brief(id?: string): Promise<string> {
    const s = this.sessions.find((x) => (id ? x.id === id : x.id === this.#shown?.spend.id));
    if (!s?.topic) throw new Error("todavía no hay ninguna jornada registrada");
    return (await writeBrief(this.client, this.paths, loadProject(this.paths, s.topic), s)).markdown;
  }

  // -------------------------------------------------------------------------
  // The CLI's own commands

  /** Run a command and return what it prints. One at a time, because they all print to the same place. */
  run(argv: string[]): Promise<string> {
    const result = this.#commands.then(async () => {
      const { result: problem, lines } = await capture(110, () => (this.#o.command ?? this.#command)(argv).then(() => null, (e: unknown) => describeApiError(e)));
      if (problem) throw new Error(problem);
      return this.say(clean(lines.map((l) => stripVTControlCharacters(l)).join("\n")));
    });
    this.#commands = result.catch(() => {});
    return result;
  }

  readonly #command = async ([name, ...rest]: string[]): Promise<void> => {
    await COMMANDS[name!]!.run({ paths: this.paths, ...parseArgv(rest) });
  };

  open(path: string): void {
    this.#o.openPath(path);
  }

  /** Messages that name a command to type name its place in the menus instead, translated to Spanish. */
  say(text: string): string {
    return inMenu(text, listProjects(this.paths))
      .replace(/Team and settings/g, "Equipo y ajustes")
      .replace(/Set up or update the team/g, "Crear o actualizar el equipo")
      .replace(/Start something/g, "Iniciar jornada")
      .replace(/Automatic sessions/g, "Jornadas automáticas")
      .replace(/Research/g, "Canales")
      .replace(/\bchoose "/g, 've a "')
      .replace(/you can choose to go over it when you start/g, "puedes autorizar pasarte al iniciar")
      .replace(/^session not started:/im, "No se inició la jornada:")
      .replace(/today's spend (\$[\d.]+) \+ session cap (\$[\d.]+) would exceed daily ceiling (\$[\d.]+)/g, "el gasto de hoy ($1) + el tope de esta jornada ($2) superaría tu límite diario de $3")
      .replace(/this month's spend (\$[\d.]+) \+ session cap (\$[\d.]+) would exceed monthly ceiling (\$[\d.]+)/g, "el gasto del mes ($1) + el tope de esta jornada ($2) superaría tu límite mensual de $3")
      .replace(/topic is paused/g, "este canal está en pausa")
      .replace(/topic ([^\s]+) is not set up in your Anthropic account yet/g, "el equipo de $1 todavía no está creado en tu cuenta de Anthropic")
      .replace(/changed since the last provision/g, "cambiaron desde la última actualización del equipo")
      .replace(/, it is free\)/g, ", es gratis)")
      .replace(/the cap for one session must be between (\$[\d.]+) and the configured (\$[\d.]+)/g, "el tope de una jornada debe estar entre $1 y $2")
      .replace(/the extra amount must be between (\$[\d.]+) and the configured session cap of (\$[\d.]+)/g, "el monto adicional debe estar entre $1 y $2")
      .replace(/session ([^\s]+) \(([^)]+)\) is still ([^;]+); one session at a time/g, "la jornada $1 ($2) sigue $3; solo puede correr una jornada a la vez")
      .replace(/the session has already stopped/g, "la jornada ya terminó")
      .replace(/the session reports no cost yet; try again in a moment/g, "la jornada aún está calculando su gasto; intenta en unos segundos")
      .replace(/authentication failed \(401\):[^\n]*/g, "falló la conexión con Anthropic (401): configura tu ANTHROPIC_API_KEY en Equipo y ajustes › Llaves y tokens")
      .replace(/rate limited \(429\); try again shortly/g, "demasiadas solicitudes seguidas (429); intenta en unos segundos");
  }
}

function roleOf(name: string): Role {
  const role = /^[A-Za-z]+/.exec(name)?.[0].toLowerCase();
  return role === "manager" || role === "researcher" || role === "designer" || role === "tester" ? role : "developer";
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

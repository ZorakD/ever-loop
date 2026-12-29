import type { FeedItem, FloorInfo, OfficeState, Person, Role, ScreenItem, SessionInfo, Story } from "../server/types.ts";
import { DESKS } from "./plan.ts";
import { World, type Wanted } from "./world.ts";

/**
 * Turns what happens in a session into what happens in the office: live, or
 * from the beginning when a session is watched again.
 */

/** A message older than this is read in the updates; nobody walks over to say it again. */
const FRESH_MS = 90_000;
/** Seconds of the session per second of watching, while nobody talks. */
const REPLAY_SPEED = 30;
/** A manager who did nothing for this long is waiting for the others. */
const BUSY_MS = 25_000;
/** How long it takes to open or close a floor of the building. */
const LID_SECONDS = 0.65;

export interface Replay {
  session: SessionInfo;
  feed: FeedItem[];
  screens: ScreenItem[];
  from: number;
  to: number;
  /** The moment of the session that is shown. */
  at: number;
  playing: boolean;
  speed: number;
}

/** Someone as shown now, live or at a moment of a session watched again. */
export interface Seen extends Wanted {
  seconds: number | null;
  costUsd: number | null;
  stopped: boolean;
}

/** What the board on the back wall shows. */
export interface News {
  session: string | null;
  topic: string | null;
  told: Array<{ id: string; text: string; at: number }>;
  from: number;
  ended: number | null;
  picture: string | null;
}

export class Stage {
  readonly world: World;
  state: OfficeState | null = null;
  /** Everything of the session shown live, in the order it happened. */
  feed: FeedItem[] = [];
  seq = 0;
  /** What was on their computers, in the order it became known. */
  #screens: ScreenItem[] = [];
  /** The last picture each of them looked at, up to the moment shown. */
  pictures = new Map<string, ScreenItem>();
  people: Seen[] = [];
  replay: Replay | null = null;
  /** Goes up when something changed that is shown outside the 3D view. */
  version = 0;
  /** True when the camera zooms out to show the whole building and street outside. */
  outside = false;
  /** How far the active floor is open: 1 open (inside), 0 closed (whole building). */
  lid = 1;
  /** Nothing moves before the office opens. */
  shut = false;
  #told = new Set<string>();
  #next = 0;
  #cachedStoreys: { version: number; value: FloorInfo[] } | null = null;
  #cachedLevel: { version: number; value: number } | null = null;
  #cachedNews: { version: number; replayAt: number; value: News } | null = null;
  #localBubbles = new Map<string, { id: string; left: number }>();

  constructor(world = new World()) {
    this.world = world;
  }

  /** The session shown, live or watched again. */
  get session(): SessionInfo | null {
    return this.replay?.session ?? this.state?.session ?? null;
  }

  /** All floors of the building (each channel is a floor: Piso 1 = Oiga esto, Piso 2 = ZorakD). */
  get storeys(): FloorInfo[] {
    if (this.#cachedStoreys?.version === this.version) return this.#cachedStoreys.value;
    const chs = this.state?.channels;
    const runningTopic = this.state?.session?.running ? this.state.session.topic : null;
    const workingNames = this.people.filter((p) => p.state === "working").map((p) => p.name);
    let value: FloorInfo[];
    if (chs && chs.length > 0) {
      value = chs.map((c) => ({
        id: c.id,
        name: c.label,
        atWork: runningTopic === c.id ? (workingNames.length ? workingNames : ["Showrunner"]) : [],
      }));
    } else {
      const id = this.state?.topic?.name ?? "oiga-esto";
      const name = this.state?.topic?.title ?? "Oiga esto";
      value = [{ id, name, atWork: runningTopic === id ? ["Showrunner"] : [] }];
    }
    this.#cachedStoreys = { version: this.version, value };
    return value;
  }

  /** Index (0-based from ground up) of the active channel floor. */
  get level(): number {
    if (this.#cachedLevel?.version === this.version) return this.#cachedLevel.value;
    const active = this.state?.topic?.name;
    const value = Math.max(0, this.storeys.findIndex((f) => f.id === active));
    this.#cachedLevel = { version: this.version, value };
    return value;
  }

  /** Step outside to view the whole building and street, or step inside the active floor. */
  setOutside(out: boolean): void {
    if (this.outside === out) return;
    if (out && this.replay) this.backToNow();
    this.outside = out;
    this.version++;
  }

  /** Optimistically switch the active floor immediately so the camera glides with zero network latency. */
  previewTopic(topicId: string): void {
    if (!this.state || this.state.topic?.name === topicId) return;
    const found = this.state.channels?.find((c) => c.id === topicId);
    if (!found) return;
    const fullTitle = found.title ?? found.label;
    this.state = {
      ...this.state,
      topic: this.state.topic
        ? { ...this.state.topic, name: found.id, title: fullTitle }
        : { name: found.id, title: fullTitle, paused: false },
    };
    this.version++;
  }

  /** What was said and done up to the moment shown. */
  get history(): FeedItem[] {
    return this.replay ? this.replay.feed.slice(0, this.#next) : this.feed;
  }

  /** Announcements and status for the wall board. */
  get news(): News {
    const replayAt = this.replay ? Math.floor(this.replay.at / 500) : -1;
    if (this.#cachedNews && this.#cachedNews.version === this.version && this.#cachedNews.replayAt === replayAt) {
      return this.#cachedNews.value;
    }
    const s = this.session;
    const told = this.history
      .filter((f) => f.headline && f.who === "Manager" && !f.to)
      .map((f) => ({ id: f.id, text: f.headline!, at: Date.parse(f.at) }));
    const from = this.replay ? this.replay.from : s ? Date.parse(s.createdAt) : 0;
    const ended = this.replay
      ? this.replay.at >= this.replay.to
        ? this.replay.to
        : null
      : s && !s.running
        ? (told.at(-1)?.at ?? Date.parse(s.createdAt) + s.workedMs)
        : null;
    const picture = [...this.pictures.values()].sort((a, b) => b.at.localeCompare(a.at))[0]?.id ?? null;
    const value: News = {
      session: s?.id ?? null,
      topic: s?.topic ?? this.state?.topic?.name ?? null,
      told,
      from,
      ended,
      picture,
    };
    this.#cachedNews = { version: this.version, replayAt, value };
    return value;
  }

  /** How much of `screens` is known already. */
  get seen(): number {
    return this.#screens.length;
  }

  /** What was on someone's computer up to the moment shown, latest first. */
  screenOf(name: string): ScreenItem[] {
    const { replay } = this;
    return (replay?.screens ?? this.#screens).filter((i) => i.who === name && (!replay || Date.parse(i.at) <= replay.at)).sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Whose computer is on each desk: of whoever sits there, else of someone of that role without a desk. */
  computers(): Map<string, string> {
    const at = new Map<string, string>();
    for (const a of this.world.actors.values()) if (a.desk) at.set(a.desk.id, a.name);
    const seated = new Set(at.values());
    for (const p of this.people) {
      const free = seated.has(p.name) ? undefined : (DESKS.find((d) => d.role === p.role && !at.has(d.id)) ?? DESKS.find((d) => d.role !== "manager" && !at.has(d.id)));
      if (free) at.set(free.id, p.name);
    }
    return at;
  }

  /** The opening curtain finishes: the office resumes smoothly where everyone already is. */
  /** Brief local 3D speech bubble from an idle/resting team member without triggering cloud session state. */
  nudgeAgent(role: Role, text: string, durationSec = 7.8): void {
    if (this.replay) return;
    const candidate =
      [...this.world.actors.values()].find((a) => a.role === role && !a.bubble) ??
      [...this.world.actors.values()].find((a) => a.role === role && a.bubble?.id.startsWith("local:")) ??
      [...this.world.actors.values()].find((a) => !a.bubble);
    if (!candidate) return;
    const id = `local:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
    candidate.bubble = { id, text, owner: false };
    this.#localBubbles.set(candidate.name, { id, left: durationSec });
    this.version++;
  }

  dismissLocalBubble(actorName: string): void {
    const actor = this.world.actors.get(actorName);
    if (actor?.bubble?.id.startsWith("local:")) {
      actor.bubble = null;
      this.#localBubbles.delete(actorName);
      this.version++;
    }
  }

  open(): void {
    if (!this.shut) return;
    this.shut = false;
  }

  receive(state: OfficeState, now = Date.now()): void {
    const before = this.state;
    const other = before === null || state.session?.id !== before.session?.id;
    this.state = state;
    if (other) {
      this.feed = [];
      this.#screens = [];
      this.seq = 0;
      this.#told.clear();
    }
    this.seq = Math.max(this.seq, ...state.feed.map((f) => f.seq));
    if (state.feed.length) this.feed = [...this.feed, ...state.feed].sort((a, b) => a.at.localeCompare(b.at));
    this.#screens.push(...state.screens);
    this.version++;
    if (this.replay) return;
    this.#showLive(other, now);
    for (const item of state.feed.toSorted((a, b) => a.at.localeCompare(b.at))) this.#tell(item, now - Date.parse(item.at) < FRESH_MS);
  }

  #showLive(placed: boolean, now = Date.now()): void {
    this.pictures = lastPictures(this.#screens);
    const s = this.state!;
    const doing = new Map(this.feed.filter((f) => f.step).map((f) => [f.who, f.text]));
    const there = (s.session?.people ?? []).filter((p) => s.session!.running || !s.team.length || s.team.some((t) => t.name === p.name));
    this.people = s.session
      ? [
          ...there.map((p): Seen => ({ ...who(p), state: p.state === "stopped" ? "done" : p.state, doing: p.state === "working" ? (doing.get(p.name) ?? "") : "", seconds: p.seconds, costUsd: p.costUsd, stopped: p.state === "stopped" })),
          ...s.team.filter((t) => !there.some((p) => p.name === t.name)).map((t): Seen => ({ ...t, state: "done", doing: "", seconds: null, costUsd: null, stopped: false })),
        ]
      : s.team.map((p) => ({ ...p, state: "done", doing: "", seconds: null, costUsd: null, stopped: false }));
    this.#want(placed, now);
  }

  /** The manager first, then whoever came last: they get a place in the lounge before the others. */
  #want(placed: boolean, now: number): void {
    const joined = new Map(this.session?.people.map((p) => [p.name, Math.min(now, Date.parse(p.joinedAt))]));
    this.world.want(this.people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || (joined.get(b.name) ?? 0) - (joined.get(a.name) ?? 0)), placed);
    if (placed) this.world.board = this.history.findLast((f) => f.headline && f.who === "Manager" && !f.to)?.headline ?? "";
  }

  #tell(item: FeedItem, aloud: boolean): void {
    if (!item.headline || this.#told.has(item.id)) return;
    this.#told.add(item.id);
    const owner = item.who === "You";
    if (!owner && !this.people.some((p) => p.name === item.who)) return;
    if (aloud) this.world.say({ id: item.id, from: owner ? null : item.who, to: item.to ?? (owner ? "Manager" : null), text: item.headline });
    else if (item.who === "Manager" && !item.to) this.world.board = item.headline;
  }

  // -------------------------------------------------------------------------
  // Watching a session again

  watch({ session, feed, screens }: Story): void {
    const sorted = feed.toSorted((a, b) => a.at.localeCompare(b.at));
    const from = Date.parse(session.people[0]?.joinedAt ?? session.createdAt);
    const to = Math.max(from, ...sorted.slice(-1).map((f) => Date.parse(f.at)));
    this.replay = { session: { ...session, running: false }, feed: sorted, screens, from, to, at: from, playing: true, speed: 1 };
    this.seek(from);
  }

  seek(at: number): void {
    const r = this.replay;
    if (!r) return;
    r.at = Math.min(r.to, Math.max(r.from, at));
    this.#next = r.feed.findIndex((f) => Date.parse(f.at) > r.at);
    if (this.#next < 0) this.#next = r.feed.length;
    this.#showThen(true);
  }

  play(playing: boolean): void {
    const r = this.replay!;
    if (playing && r.at >= r.to) this.seek(r.from);
    r.playing = playing;
    this.version++;
  }

  speed(speed: number): void {
    this.replay!.speed = speed;
    this.version++;
  }

  backToNow(): void {
    this.replay = null;
    this.world.pace = 1;
    this.#showLive(true);
    this.version++;
  }

  #showThen(placed: boolean): void {
    const r = this.replay!;
    this.pictures = lastPictures(r.screens, r.at);
    this.people = peopleAt(r.session, r.feed.slice(0, this.#next), r.at, r.at >= r.to);
    this.#want(placed, r.at);
    this.version++;
  }

  tick(seconds: number, frozen = false): void {
    const targetLid = this.outside ? 0 : 1;
    if (this.lid !== targetLid) {
      const step = this.world.still ? 1 : Math.min(seconds, 0.05) / LID_SECONDS;
      this.lid = targetLid ? Math.min(1, this.lid + step) : Math.max(0, this.lid - step);
      if (this.lid === 0 || this.lid === 1) this.version++;
    }
    if (this.shut || frozen) return;
    if (this.#localBubbles.size > 0) {
      const dt = Math.min(seconds, 0.1);
      for (const [actorName, entry] of this.#localBubbles) {
        const actor = this.world.actors.get(actorName);
        if (!actor || actor.bubble?.id !== entry.id) {
          this.#localBubbles.delete(actorName);
          continue;
        }
        entry.left -= dt;
        if (entry.left <= 0) {
          actor.bubble = null;
          this.#localBubbles.delete(actorName);
          this.version++;
        }
      }
    }
    if (this.shut) return;
    const r = this.replay;
    if (r) {
      this.world.pace = r.playing ? r.speed : 0;
      // While people talk, time nearly stands still, or they would fall behind.
      const talks = this.world.talks;
      if (r.playing && r.at < r.to && talks < 3) {
        r.at = Math.min(r.to, r.at + Math.min(seconds, 0.1) * 1000 * REPLAY_SPEED * r.speed * (talks ? 0.1 : 1));
        const before = this.#next;
        const told: FeedItem[] = [];
        while (this.#next < r.feed.length && Date.parse(r.feed[this.#next]!.at) <= r.at) {
          const item = r.feed[this.#next++]!;
          told.push(item);
          if (item.headline) break; // one message at a time
        }
        if (this.#next !== before || r.at >= r.to) {
          this.#showThen(false);
          for (const { id, headline, who, to } of told) if (headline) this.world.say({ id, from: who === "You" ? null : who, to: to ?? (who === "You" ? "Manager" : null), text: headline });
        }
        if (r.at >= r.to) r.playing = this.world.talks > 0;
      } else if (r.playing && r.at >= r.to && !talks) {
        r.playing = false;
        this.version++;
      }
    }
    this.world.tick(seconds);
  }
}

function lastPictures(screens: readonly ScreenItem[], until = Infinity): Map<string, ScreenItem> {
  const last = new Map<string, ScreenItem>();
  for (const i of screens) if (i.kind === "picture" && Date.parse(i.at) <= until && i.at >= (last.get(i.who)?.at ?? "")) last.set(i.who, i);
  return last;
}

const who = ({ name, role }: Person) => ({ name, role });

/** Who was there at a moment of a session, and what they were doing. */
export function peopleAt(session: SessionInfo, feed: readonly FeedItem[], at: number, over: boolean): Seen[] {
  const step = new Map<string, string>();
  const task = new Map<string, number>();
  const report = new Map<string, number>();
  let manager = 0;
  for (const f of feed) {
    const time = Date.parse(f.at);
    if (f.step) step.set(f.who, f.text);
    if (f.who === "Manager") manager = time;
    if (f.who === "Manager" && f.to) task.set(f.to, time);
    if (f.to === "Manager" && f.who !== "You") report.set(f.who, time);
  }
  const present = session.people.filter((p) => Date.parse(p.joinedAt) <= at);
  const working = (p: Person) => !over && (task.get(p.name) ?? Date.parse(p.joinedAt)) >= (report.get(p.name) ?? 0);
  const others = present.some((p) => p.role !== "manager" && working(p));
  return present.map((p) => {
    const state = p.role !== "manager" ? (working(p) ? "working" : "done") : over ? "done" : others && at - manager > BUSY_MS ? "waiting" : "working";
    return { ...who(p), state, doing: state === "working" ? (step.get(p.name) ?? "") : "", seconds: null, costUsd: null, stopped: false };
  });
}

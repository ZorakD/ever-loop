import type { AgentColor, Role } from "../server/types.ts";
import { Ori } from "./ori.ts";
import { choose, count, LASTS, together, type Counts } from "./pastimes.ts";
import { BOARD, DESKS, DOOR, isFree, LOUNGE, STROLL, way, type Desk, type Pastime, type Point, type Rest, type RestSpot, type Spot } from "./plan.ts";
import { Race } from "./race.ts";
import { Rally } from "./rally.ts";

/**
 * The people in the office and what they are doing there. It knows nothing
 * about drawing: the scene reads positions and poses from it on every frame.
 */

/** What someone should be doing, as far as the session says. */
export interface Wanted {
  name: string;
  role: Role;
  color?: AgentColor | null;
  state: "working" | "waiting" | "done";
  /** The latest step, in words. */
  doing: string;
}

export interface Talk {
  id: string;
  /** Null when the owner says it. */
  from: string | null;
  /** Null when it is said to everyone. */
  to: string | null;
  text: string;
}

export type Pose = "walk" | "type" | "read" | "think" | "talk" | "listen" | "stand" | Rest;

export interface Actor extends Spot {
  name: string;
  role: Role;
  color: AgentColor | null;
  pose: Pose;
  state: Wanted["state"];
  doing: string;
  /** What it says, or what the owner says to it. */
  bubble: { id: string; text: string; owner: boolean } | null;
  path: Point[];
  goal: Goal | null;
  desk: Desk | null;
  /** Where they do something else, while there is no work for them. */
  rest: RestSpot<Pastime> | null;
  /** Until when they do that, or until when the manager stays where it is while waiting. */
  restUntil: number;
  /** Increments each time they sit down at a new lounge spot so their prop stays stable during the sit. */
  restTurn: number;
  /** When they get up to do something else. */
  getsUp: number;
}

export type LoungeProp = "kindle" | "book" | "switch" | "phone";
export type BeanbagProp = "snes" | "kindle" | "phone" | "book";

/**
 * What someone seated in the main sofa/armchair lounge holds:
 * - At most 1 person on the sofa picks up the Nintendo Switch from the coffee table.
 * - Everyone else alternates naturally between Kindle e-book, smartphone, and physical hardcover book.
 */
export function loungePropOf(a: Actor, world: World): LoungeProp | null {
  if (a.pose !== "book") return null;
  const onSofa = (x: Actor) => x.pose === "book" && Math.abs(x.z - 1.0) < 0.12;
  const wantsSwitch = (x: Actor) => {
    const h = (x.name.charCodeAt(0) + x.name.length * 3 + x.restTurn * 7 + Math.round((x.x + 10) * 10)) % 7;
    return h < 2;
  };
  if (onSofa(a) && wantsSwitch(a)) {
    const holder = [...world.actors.values()]
      .filter((x) => onSofa(x) && wantsSwitch(x))
      .sort((p, q) => p.x - q.x || p.name.localeCompare(q.name))[0];
    if (holder === a) return "switch";
  }
  const seed = (a.name.charCodeAt(0) + a.name.length * 5 + a.restTurn * 3 + Math.round((a.x + 10) * 4)) % 8;
  if (seed < 3) return "kindle";
  if (seed < 5) return "phone";
  if (seed < 7) return "book";
  return "kindle";
}

/**
 * What someone seated on the beanbags in the retro CRT corner does:
 * - ~50% play the retro SNES looking up at the CRT TV.
 * - ~50% just chill on the beanbag checking their smartphone, reading on their Kindle, or reading a book.
 */
export function beanbagPropOf(a: Actor): BeanbagProp | null {
  if (a.pose !== "console") return null;
  const seed = (a.name.charCodeAt(0) + a.name.length * 7 + a.restTurn * 5 + Math.round((a.z + 5) * 10)) % 10;
  if (seed < 5) return "snes";
  if (seed < 7) return "phone";
  if (seed < 9) return "kindle";
  return "book";
}

interface Goal extends Spot {
  pose: Pose;
  /** Steps out of the door, and is gone. */
  leaves?: boolean;
}

interface Active extends Talk {
  at: Spot | null;
  /** Seconds of speaking left; null while people are on their way. */
  left: number | null;
  waited: number;
}

const WALK = 1.9;
const GAMERS = LOUNGE.filter((s) => s.kind === "board game");
const SOON = 45;
const same = (a: Spot | null, b: Spot | null) => a !== null && b !== null && a.x === b.x && a.z === b.z;

export class World {
  readonly actors = new Map<string, Actor>();
  /** Those who went home, because the lounge is full. */
  readonly away = new Set<string>();
  /** Goes up when someone comes or goes. */
  version = 0;
  /** What the manager told everyone last. It is on the board. */
  board = "";
  /** The games of those who have nothing to do. */
  readonly rally: Rally;
  readonly race: Race;
  /** The studio's black cat wandering around the room and resting in his teepee. */
  readonly ori: Ori;
  /** How fast time passes. */
  pace = 1;
  /** Places instead of walks, for people who prefer less motion. */
  still = false;
  #wanted: Wanted[] = [];
  #queue: Talk[] = [];
  #active: Active[] = [];
  #now = 0;
  /** Before that, nobody else who rests begins with something new. */
  #calm = 0;
  readonly #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
    this.race = new Race(random);
    this.rally = new Rally(random);
    this.ori = new Ori(random);
  }

  /** Conversations under way or still to come. */
  get talks(): number {
    return this.#queue.length + this.#active.length;
  }

  say(talk: Talk): void {
    this.#queue.push(talk);
  }

  /** Forget all conversations, for example after a jump in time. */
  hush(): void {
    this.#queue = [];
    this.#active = [];
    for (const a of this.actors.values()) a.bubble = null;
  }

  /** Who should be here and doing what. With `placed`, everyone is there at once instead of walking. */
  want(people: Wanted[], placed = false): void {
    this.#wanted = people;
    const names = new Set(people.map((p) => p.name));
    for (const name of this.actors.keys()) if (!names.has(name)) this.#remove(name);
    for (const name of this.away) if (!names.has(name)) this.away.delete(name);
    for (const p of people) {
      const a = this.actors.get(p.name);
      if (a) {
        a.role = p.role;
        a.doing = p.doing;
        if (a.state !== p.state) {
          a.state = p.state;
          a.restUntil = a.getsUp = 0;
          if (p.state === "done") a.desk = null;
        }
      } else if (placed || p.state !== "done" || !this.away.has(p.name)) {
        this.actors.set(p.name, { ...DOOR.outside, ...p, color: p.color ?? null, pose: "stand", bubble: null, path: [], goal: null, desk: null, rest: null, restUntil: 0, restTurn: 0, getsUp: 0 });
        this.away.delete(p.name);
        this.version++;
      }
    }
    this.#share([], placed);
    if (!placed && !this.still) return;
    if (placed) this.hush();
    // Those at work choose their desks before the others look for a place to rest.
    for (const a of [...this.actors.values()].sort((x, y) => Number(x.state === "done") - Number(y.state === "done"))) {
      if (!placed && a.goal) continue;
      a.goal = null;
      const goal = this.#goalOf(a);
      Object.assign(a, { goal, path: [], x: goal.x, z: goal.z, face: goal.face, pose: goal.pose });
      if (goal.leaves) this.#leave(a);
    }
  }

  tick(seconds: number): void {
    const dt = Math.min(seconds, 0.1) * this.pace;
    this.#now += dt;
    this.#talk(dt);
    for (const a of [...this.actors.values()]) {
      const talk = this.#active.find((t) => t.from === a.name || t.to === a.name);
      if (talk && this.#inTalk(a, talk, dt)) continue;
      const goal = this.#goalOf(a);
      if (!same(goal, a.goal)) a.path = way(a, goal);
      a.goal = goal;
      if (!this.#walk(a, dt)) continue;
      if (goal.leaves) this.#leave(a);
      else {
        a.pose = goal.pose;
        this.#turn(a, goal.face, dt);
      }
    }
    this.#rotate();
    this.ori.tick(dt, this.still);
    this.race.tick(
      this.still ? 0 : Math.min(seconds, 0.1),
      GAMERS.map((s) => {
        const a = [...this.actors.values()].find((x) => same(x, s));
        return a ? { name: a.name, plays: a.pose === "board game" && a.rest === s } : null;
      }),
    );
  }

  /** Whether it is their turn to say something over a coffee. */
  chats(a: Actor, seconds: number): boolean {
    const other = [...this.actors.values()].find((x) => x !== a && x.pose === "chat");
    return other !== undefined && (Math.sin(seconds * 0.9) + 0.5 * Math.sin(seconds * 0.37) > 0) === (a.z < other.z);
  }

  #remove(name: string): void {
    this.actors.delete(name);
    this.version++;
    this.#queue = this.#queue.filter((t) => t.from !== name && t.to !== name);
    this.#active = this.#active.filter((t) => t.from !== name && t.to !== name);
  }

  #leave(a: Actor): void {
    this.away.add(a.name);
    this.#remove(a.name);
  }

  // -------------------------------------------------------------------------
  // Where people want to be

  #goalOf(a: Actor): Goal {
    if (a.state === "working") {
      a.desk ??= this.#freeDesk(a.role);
      if (a.desk) return { ...a.desk.sit, pose: poseFor(a.doing) };
      return { ...BOARD, pose: "read" };
    }
    if (a.state === "waiting") {
      a.desk ??= this.#freeDesk(a.role);
      if (a.goal && (a.path.length || this.#now < a.restUntil)) return a.goal;
      const others = STROLL.filter((s) => !same(s, a.goal) && !this.#taken(s, a));
      const { kind, ...spot } = others[Math.floor(this.#random() * others.length)] ?? STROLL.at(-1)!;
      a.restUntil = this.#now + 18 + this.#random() * 14;
      return { ...spot, pose: kind };
    }
    if (a.goal && this.#now < a.getsUp) return a.goal;
    if (!a.rest) return { ...DOOR.outside, pose: "stand", leaves: true };
    const { x, z, face, kind } = a.rest;
    return { x, z, face, pose: kind };
  }

  /** Now and then somebody has had enough of what they do. A game ends for all who play it, and there is always some time between two changes. */
  #rotate(): void {
    const resting = [...this.actors.values()].filter((a) => a.state === "done" && a.rest);
    const who = (kind: Pastime) => resting.filter((a) => a.rest!.kind === kind);
    const enough = (a: Actor) => a.restUntil <= this.#now;
    const players = who("table tennis");
    this.race.last = who("board game").some(enough);
    this.rally.last = players.some(enough) || players.length < 2 || !players.every((a) => a.pose === "table tennis" && same(a, a.rest));
    if (this.still || this.#now < this.#calm) return;
    for (const a of resting.filter(enough).sort((x, y) => x.restUntil - y.restUntil)) {
      const { kind } = a.rest!;
      const group = together(kind) ? who(kind) : [a];
      if ((kind === "board game" && !this.race.over) || (kind === "table tennis" && !this.rally.over) || group.some((x) => this.#busy(x))) continue;
      if (!this.#share(group)) for (const x of group) x.restUntil = this.#now + 30;
      this.#calm = this.#now + 11 + this.#random() * 11;
      return;
    }
  }

  #busy(a: Actor): boolean {
    return a.path.length > 0 || this.#active.some((t) => t.from === a.name || t.to === a.name);
  }

  #share(enough: Actor[] = [], placed = false): boolean {
    const all = [...this.actors.values()];
    for (const a of all) if (a.state !== "done") a.rest = null;
    const resting = this.#wanted.map((p) => this.actors.get(p.name)).filter((a) => a?.state === "done") as Actor[];
    const coffee = !all.some((a) => a.state !== "done" && LOUNGE.some((s) => s.kind === "chat" && same(a.goal, s)));
    const n = Math.min(resting.length, LOUNGE.filter((s) => coffee || s.kind !== "chat").length);
    const having = resting.filter((a) => a.rest && !enough.includes(a));
    let stay = having.filter((a) => !together(a.rest!.kind) || having.some((b) => b !== a && b.rest!.kind === a.rest!.kind));
    if (stay.length >= n) return true;

    const tired = enough[0]?.rest?.kind;
    const counted = (people: Actor[]) => count(people.map((a) => a.rest!.kind));
    const now = counted(stay);
    const free = stay.filter((a) => !this.#busy(a));
    const ways = (asks: Counts, joins = !this.race.last) => choose(n, now, { tired, asks, joins, coffee }, this.#random);
    const wayChoice = ways(counted(free.filter((a) => a.restUntil - this.#now < SOON))) ?? ways(counted(free)) ?? (tired ? null : ways(now, true));
    if (!wayChoice) return false;

    const asked: Actor[] = [];
    for (const kind of ["book", "console"] as const) {
      const here = stay.filter((a) => a.rest!.kind === kind).sort((a, b) => Number(this.#busy(a)) - Number(this.#busy(b)) || a.restUntil - b.restUntil);
      asked.push(...here.slice(0, wayChoice.asked[kind]));
    }
    stay = stay.filter((a) => !asked.includes(a));
    const open = (Object.entries(wayChoice.to) as Array<[Pastime, number]>)
      .sort(([a], [b]) => Number(b === tired) - Number(a === tired))
      .flatMap(([kind, many]) => {
        const there = stay.filter((a) => a.rest!.kind === kind);
        const places = LOUNGE.filter((s) => s.kind === kind && !there.some((a) => a.rest === s));
        const until = there[0]?.restUntil ?? this.#until(kind, placed);
        return (together(kind) ? places : this.#mixed(places)).slice(0, many - there.length).map((spot) => ({ spot, until: together(kind) ? until : this.#until(kind, placed) }));
      });
    const others = resting.filter((a) => !stay.includes(a) && !asked.includes(a));
    const chosen = [...asked, ...this.#mixed(others.slice(0, open.length - asked.length))];
    for (const a of others) {
      const mine = tired ? -1 : open.findIndex((o) => o.spot === a.rest);
      a.rest = mine < 0 ? null : a.rest;
      if (mine >= 0) a.restUntil = open.splice(mine, 1)[0]!.until;
    }
    let up = 0;
    for (const a of chosen) {
      if (a.rest && !asked.includes(a)) continue;
      const { spot, until } = open.shift()!;
      if (a.rest !== spot) a.restTurn++;
      Object.assign(a, { rest: spot, restUntil: until });
      if (tired) a.getsUp = this.#now + (up++ + this.#random()) * 0.5;
    }
    return true;
  }

  #until(kind: Pastime, placed: boolean): number {
    const [least, most] = LASTS[kind];
    const lasts = least + this.#random() * (most - least);
    return this.#now + (placed ? lasts * (0.2 + 0.8 * this.#random()) : lasts);
  }

  #mixed<T>(list: readonly T[]): T[] {
    return list.map((value) => ({ value, at: this.#random() })).sort((a, b) => a.at - b.at).map((x) => x.value);
  }

  #taken(spot: Spot, by: Actor): boolean {
    for (const a of this.actors.values()) if (a !== by && same(a.goal, spot)) return true;
    return false;
  }

  #freeDesk(role: Role): Desk | null {
    const taken = new Set([...this.actors.values()].map((a) => a.desk?.id));
    const free = DESKS.filter((d) => !taken.has(d.id));
    return free.find((d) => d.role === role) ?? free.find((d) => d.role !== "manager") ?? null;
  }

  // -------------------------------------------------------------------------
  // Moving

  #walk(a: Actor, dt: number): boolean {
    if (this.still && a.path.length) {
      const end = a.path.at(-1)!;
      a.x = end.x;
      a.z = end.z;
      a.path = [];
    }
    let room = WALK * dt;
    while (a.path.length) {
      const next = a.path[0]!;
      const dx = next.x - a.x;
      const dz = next.z - a.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= room) {
        a.x = next.x;
        a.z = next.z;
        a.path.shift();
        room -= distance;
        continue;
      }
      a.x += (dx / distance) * room;
      a.z += (dz / distance) * room;
      this.#turn(a, Math.atan2(dx, dz), dt);
      a.pose = "walk";
      return false;
    }
    return true;
  }

  #turn(a: Actor, face: number, dt: number): void {
    const off = Math.atan2(Math.sin(face - a.face), Math.cos(face - a.face));
    a.face += off * Math.min(1, dt * 9);
  }

  // -------------------------------------------------------------------------
  // Talking

  #talk(dt: number): void {
    const busy = new Set(this.#active.flatMap((t) => [t.from, t.to]).filter((n) => n !== null));
    this.#queue = this.#queue.filter((t) => {
      const who = [t.from, t.to].filter((n) => n !== null);
      const free = who.every((n) => !busy.has(n));
      for (const n of who) busy.add(n);
      if (!free) return true;
      if (who.every((n) => this.actors.has(n))) {
        this.#active.push({ ...t, at: null, left: null, waited: 0 });
        const listener = t.to === null ? null : this.actors.get(t.to)!;
        if (listener?.state === "waiting") this.#sitDown(listener);
      }
      return false;
    });

    for (const t of this.#active) {
      const from = t.from === null ? null : this.actors.get(t.from)!;
      const to = t.to === null ? null : this.actors.get(t.to)!;
      if (t.left === null) {
        t.waited += dt;
        const ready = [from, to].every((a) => !a || a.path.length === 0) && (t.at !== null || !from);
        if (!ready && t.waited < 14) continue;
        for (const a of [from, to]) {
          if (!a?.path.length) continue;
          a.path = [];
          a.goal = null;
        }
        const isInternal = Boolean(from && to);
        t.left = isInternal ? Math.min(4.4, Math.max(2.6, t.text.length * 0.045)) : Math.min(8, Math.max(3.5, t.text.length * 0.07));
        const speaker = from ?? to;
        if (speaker) speaker.bubble = { id: t.id, text: t.text, owner: !from };
        if (from && !to) this.board = t.text;
      } else {
        t.left -= dt;
        if (t.left <= 0) for (const a of [from, to]) if (a?.bubble?.id === t.id) a.bubble = null;
      }
    }
    this.#active = this.#active.filter((t) => t.left === null || t.left > 0);
  }

  #sitDown(a: Actor): void {
    a.desk ??= this.#freeDesk(a.role);
    if (!a.desk) return;
    a.goal = { ...a.desk.sit, pose: "desk" };
    a.path = way(a, a.goal);
    a.restUntil = this.#now + 20;
  }

  #inTalk(a: Actor, t: Active, dt: number): boolean {
    if (t.from === a.name) {
      if (t.left !== null) {
        a.pose = "talk";
        const to = t.to === null ? null : this.actors.get(t.to)!;
        this.#turn(a, to ? Math.atan2(to.x - a.x, to.z - a.z) : BOARD.face, dt);
        return true;
      }
      if (!t.at) {
        t.at = this.#meetingPlace(a, t.to);
        a.path = way(a, t.at);
        a.goal = null;
      }
      if (this.#walk(a, dt)) a.pose = "stand";
      return true;
    }
    if (t.left === null) return false;
    a.pose = "listen";
    const from = t.from === null ? null : this.actors.get(t.from)!;
    if (from) this.#turn(a, Math.atan2(from.x - a.x, from.z - a.z), dt);
    return true;
  }

  #meetingPlace(from: Actor, to: string | null): Spot {
    if (to === null) return BOARD;
    const other = this.actors.get(to)!;
    const used = this.#active.map((t) => t.at);
    const goal = other.goal ?? this.#goalOf(other);
    if (other.desk && same(goal, other.desk.sit)) return other.desk.visit.find((s) => !used.some((u) => same(u, s))) ?? other.desk.visit[0]!;
    const angle = Math.atan2(from.x - goal.x, from.z - goal.z);
    for (const turn of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1, Math.PI]) {
      const spot = { x: goal.x + Math.sin(angle + turn) * 1.05, z: goal.z + Math.cos(angle + turn) * 1.05, face: angle + turn + Math.PI };
      if (isFree(spot)) return spot;
    }
    return { ...DOOR.inside };
  }
}

function poseFor(doing: string): Pose {
  if (/^(reads|opens|searches)\b/.test(doing)) return "read";
  return /^waits\b/.test(doing) ? "think" : "type";
}

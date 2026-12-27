import type { Role } from "../server/types.ts";

/**
 * The floor plan. Units are meters. x runs to the right, z towards the viewer.
 * The walls are at the back and on the left; the other two sides are open.
 * A direction is an angle: 0 looks at the viewer, FACE.right along x.
 */

export const ROOM = { left: -9, right: 9, back: -6, front: 6, height: 2.7 };
/** From one floor of the building to the next. */
export const LEVEL = 3.15;
export const FACE = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

export interface Point {
  x: number;
  z: number;
}

export interface Spot extends Point {
  face: number;
}

export interface Desk extends Spot {
  id: string;
  role: Role;
  sit: Spot;
  /** Where others stand to talk to whoever sits here. */
  visit: Spot[];
}

function desk(id: string, role: Role, x: number, z: number, face: number, visit: Spot[]): Desk {
  return { id, role, x, z, face, sit: { x: x - Math.sin(face) * 0.62, z: z - Math.cos(face) * 0.62, face }, visit };
}

const inFront = (x: number, z: number): Spot[] => [0, -0.75, 0.75].map((dx) => ({ x: x + dx, z: z + 0.95, face: FACE.back }));

export const DESKS: Desk[] = [
  desk("manager", "manager", -5.9, -3.35, FACE.front, inFront(-5.9, -3.35)),
  desk("researcher", "researcher", 2.25, -3.1, FACE.front, inFront(2.25, -3.1)),
  desk("designer", "designer", 5.55, -1.55, FACE.left, [
    { x: 4.6, z: -1.55, face: FACE.right },
    { x: 4.6, z: -2.2, face: FACE.right },
    { x: 4.6, z: -0.9, face: FACE.right },
  ]),
  desk("tester", "tester", 2.45, 2.25, FACE.front, inFront(2.45, 2.25)),
];

/** What people do when they have nothing to do. */
export type Pastime = "board game" | "table tennis" | "book" | "console" | "chat";
/** That, and where the manager is while waiting. */
export type Rest = Pastime | "coffee" | "window" | "board" | "desk";
export type Seat = "sofa" | "armchair" | "beanbag" | "pouf";

export interface RestSpot<Kind = Rest> extends Spot {
  kind: Kind;
  /** What they sit on, unless they stand. */
  seat?: Seat;
}

/** Ori's cozy cat teepee tent in the warm back-right corner near the bookshelf and olive tree. */
export const TEEPEE = { x: 6.1, z: -4.65, r: 0.33, face: 0.18 };
/** Ori's 2-tier sisal scratching tower + lounge scratcher in the open front-right foreground. */
export const SCRATCHER = { x: 6.65, z: 5.0, face: FACE.left };
/** Ori's wall-mounted climbing steps and elevated cat lounge stand on the front-left plaster wall. */
export const WALL_PERCH = { x: ROOM.left, z: 5.56, face: FACE.right };

/** The round table with the board game, on the free floor between the lounge and the desks. */
export const GAME = { x: -1.45, z: -0.25, r: 0.42, top: 0.48 };
/** How far from its edge a player of middle size sits. */
export const SIT = 0.4;
const atGame = (around: number): RestSpot<Pastime> => {
  const far = GAME.r + SIT;
  return { kind: "board game", seat: "pouf", x: GAME.x + Math.sin(around) * far, z: GAME.z - Math.cos(around) * far, face: -around };
};

/** World center of the Sony Trinitron CRT screen in the right-side gamer corner. */
export const CRT_SCREEN = { x: 7.36, y: 0.78, z: 2.14 };

/** Where people are when they have nothing to do. `pastimes.ts` says how many do what. */
export const LOUNGE: Array<RestSpot<Pastime>> = [
  atGame(0),
  atGame(Math.PI),
  atGame(Math.PI / 2),
  atGame(-Math.PI / 2),
  { kind: "table tennis", x: -2.6, z: 4.0, face: FACE.right },
  { kind: "table tennis", x: 0.3, z: 4.0, face: FACE.left },
  { kind: "book", seat: "armchair", x: -6.75, z: 2.45, face: FACE.right },
  { kind: "book", seat: "sofa", x: -5.45, z: 1.0, face: FACE.front },
  { kind: "book", seat: "sofa", x: -4.6, z: 1.0, face: FACE.front },
  { kind: "book", seat: "sofa", x: -3.75, z: 1.0, face: FACE.front },
  { kind: "console", seat: "beanbag", x: 5.75, z: 1.78, face: 1.35 },
  { kind: "console", seat: "beanbag", x: 5.75, z: 2.92, face: 2.02 },
  // They look at each other, and a bit into the room.
  { kind: "chat", x: -7.75, z: -0.55, face: 0.3 },
  { kind: "chat", x: -7.75, z: 0.35, face: Math.PI - 0.3 },
];

/** Center of the wall board on the back wall, cleanly framing the open central corridor. */
export const WALL = -1.95;

/** Where the manager goes while the others work. */
export const STROLL: RestSpot[] = [
  { kind: "coffee", x: -7.75, z: -0.55, face: FACE.left },
  { kind: "window", x: -8.3, z: -2.2, face: FACE.left },
  { kind: "board", x: WALL, z: -4.8, face: FACE.back },
  { kind: "desk", ...DESKS[0]!.sit },
];

export const BOARD: Spot = { x: -0.65, z: -4.95, face: -0.35 };
export const DOOR = { z: 4.6, inside: { x: -8.3, z: 4.6, face: FACE.right }, outside: { x: -10.4, z: 4.6, face: FACE.right } };

interface Box extends Point {
  /** Whole width along x and depth along z. */
  w: number;
  d: number;
}

const deskBox = (d: Desk): Box => {
  const span = d.role === "manager" ? 1.8 : 1.5;
  return Math.abs(Math.sin(d.face)) > 0.5 ? { x: d.x, z: d.z, w: 0.75, d: span } : { x: d.x, z: d.z, w: span, d: 0.75 };
};

export const FURNITURE = {
  shelf: { x: 4.25, z: -5.72, w: 6.9, d: 0.4 },
  retroCorner: { x: 7.55, z: 2.35, w: 0.62, d: 1.3 },
  beanbags: LOUNGE.filter((s) => s.seat === "beanbag").map((s) => ({
    x: s.x - Math.sin(s.face) * 0.05,
    z: s.z - Math.cos(s.face) * 0.05,
    w: 0.74,
    d: 0.74,
  })),
  chairs: DESKS.map((d) => ({ x: d.sit.x, z: d.sit.z, w: 0.46, d: 0.46 })),
  counter: { x: -8.6, z: -0.1, w: 0.6, d: 2.2 },
  sofa: { x: -4.6, z: 0.85, w: 2.9, d: 0.8 },
  coffeeTable: { x: -4.7, z: 2.45, w: 1.3, d: 0.7 },
  game: { x: GAME.x, z: GAME.z, w: GAME.r * 2, d: GAME.r * 2 },
  poufs: LOUNGE.filter((s) => s.seat === "pouf").map((s) => ({ x: s.x + Math.sin(s.face) * 0.06, z: s.z + Math.cos(s.face) * 0.06, w: 0.46, d: 0.46 })),
  armchair: { x: -6.85, z: 2.45, w: 0.85, d: 0.9 },
  teepee: { x: TEEPEE.x, z: TEEPEE.z, w: 0.62, d: 0.62 },
  scratcher: { x: SCRATCHER.x, z: SCRATCHER.z, w: 0.56, d: 0.46 },
  oriStation: { x: -8.64, z: -3.08, w: 0.36, d: 0.62 },
  lamp: { x: -6.35, z: 0.75, w: 0.3, d: 0.3 },
  floorLamps: [
    { x: -7.95, z: 3.42, w: 0.32, d: 0.32 },
    { x: 7.85, z: -2.4, w: 0.44, d: 0.44 },
  ],
  tennis: { x: -1.15, z: 4.0, w: 2.1, d: 1.15 },
  safe: { x: -4.15, z: -5.6, w: 0.6, d: 0.55 },
  plantBack: { x: -8.45, z: -5.45, w: 0.6, d: 0.6 },
  plantRight: { x: 8.32, z: -5.32, w: 0.6, d: 0.6 },
  plantFront: { x: 7.55, z: 4.05, w: 0.6, d: 0.6 },
  extraPlants: [
    { x: -8.35, z: 1.65, w: 0.5, d: 0.5 },
    { x: 0.25, z: -5.48, w: 0.5, d: 0.5 },
    { x: -7.55, z: -5.25, w: 0.36, d: 0.36 },
    { x: 7.55, z: 1.15, w: 0.38, d: 0.38 },
  ],
} satisfies Record<string, Box | Box[]>;

const BODY = 0.22;
const CELL = 0.25;
const COLUMNS = Math.round((ROOM.right - ROOM.left) / CELL);
const ROWS = Math.round((ROOM.front - ROOM.back) / CELL);

const blocked: boolean[] = (() => {
  const boxes: Box[] = [...DESKS.map(deskBox), ...Object.values(FURNITURE).flat()];
  return Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const { x, z } = center(i);
    return boxes.some((b) => Math.abs(x - b.x) < b.w / 2 + BODY && Math.abs(z - b.z) < b.d / 2 + BODY);
  });
})();

function center(cell: number): Point {
  return { x: ROOM.left + ((cell % COLUMNS) + 0.5) * CELL, z: ROOM.back + (Math.floor(cell / COLUMNS) + 0.5) * CELL };
}

function nearestFree({ x, z }: Point): number {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < blocked.length; i++) {
    if (blocked[i]) continue;
    const c = center(i);
    const d = (c.x - x) ** 2 + (c.z - z) ** 2;
    if (d < least) [best, least] = [i, d];
  }
  return best;
}

export function isFree({ x, z }: Point): boolean {
  const column = Math.floor((x - ROOM.left) / CELL);
  const row = Math.floor((z - ROOM.back) / CELL);
  return column >= 0 && column < COLUMNS && row >= 0 && row < ROWS && !blocked[row * COLUMNS + column];
}

/** Also a little to both sides, so that nobody brushes against a corner. */
function clearLine(a: Point, b: Point): boolean {
  const long = Math.hypot(b.x - a.x, b.z - a.z);
  const [dx, dz] = [(b.x - a.x) / long, (b.z - a.z) / long];
  for (let at = 0.02; at < long; at += 0.02) for (const side of [-0.07, 0, 0.07]) if (!isFree({ x: a.x + dx * at - dz * side, z: a.z + dz * at + dx * side })) return false;
  return true;
}

/** The way from one place to another, around the furniture. Ends exactly at `to`. */
export function way(from: Point, to: Point): Point[] {
  // The hall behind the door is not part of the room.
  if (from.x < ROOM.left) return [DOOR.inside, ...(to.x < ROOM.left ? [to] : way(DOOR.inside, to))];
  if (to.x < ROOM.left) return [...way(from, DOOR.inside), to];
  const start = nearestFree(from);
  const goal = nearestFree(to);
  const end = center(goal);
  const cost = new Map([[start, 0]]);
  const came = new Map<number, number>();
  const open = new Set([start]);
  const guess = (i: number) => Math.hypot(center(i).x - end.x, center(i).z - end.z);
  while (open.size) {
    let here = -1;
    let least = Infinity;
    for (const i of open) {
      const f = cost.get(i)! + guess(i);
      if (f < least) [here, least] = [i, f];
    }
    if (here === goal) break;
    open.delete(here);
    const column = here % COLUMNS;
    const row = Math.floor(here / COLUMNS);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const [c, r] = [column + dx, row + dz];
      if (c < 0 || c >= COLUMNS || r < 0 || r >= ROWS) continue;
      const next = r * COLUMNS + c;
      if (blocked[next] || (dx && dz && (blocked[row * COLUMNS + c] || blocked[r * COLUMNS + column]))) continue;
      const total = cost.get(here)! + (dx && dz ? Math.SQRT2 : 1) * CELL;
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      came.set(next, here);
      open.add(next);
    }
  }
  const cells = [end];
  for (let i = goal; came.has(i); ) cells.unshift(center((i = came.get(i)!)));
  if (isFree(from)) cells[0] = from;
  // Straight lines instead of steps from cell to cell.
  const path: Point[] = [];
  for (let i = 0; i < cells.length - 1; ) {
    let far = cells.length - 1;
    while (far > i + 1 && !clearLine(cells[i]!, cells[far]!)) far--;
    path.push(cells[far]!);
    i = far;
  }
  return [...path, { x: to.x, z: to.z }];
}

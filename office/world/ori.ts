import { FACE, SCRATCHER, TEEPEE, way, type Point, type Spot } from "./plan.ts";

/**
 * Ori: the studio's black cat living across the entire room.
 * His 4 stations are spread across all 4 quadrants of the map:
 * - Back-Right: his teepee tent (entering/exiting through its front doorway)
 * - Front-Right: his sisal scratching post + curved scratcher
 * - Front-Left: his wall-mounted climbing steps & elevated lounge stand
 * - Back-Left: his water fountain & kibble bowl
 * Plus open-floor & lounge-rug spots where he flops over for a happy belly-up "rodadita"!
 */

export type OriActivity = "teepee" | "scratch" | "perch" | "food" | "roll" | "rug" | "retro" | "boss";

interface OriSpot extends Spot {
  id: OriActivity;
  weight: number;
  lasts: readonly [min: number, max: number];
}

interface WayStep {
  x: number;
  y: number;
  z: number;
  jump?: boolean;
}

interface JumpArc {
  sx: number;
  sy: number;
  sz: number;
  tx: number;
  ty: number;
  tz: number;
  t: number;
  dur: number;
  pause: number;
}

/** Threshold right in front of the teepee doorway so Ori always enters/exits through the tent opening. */
const TEEPEE_DOOR: Point = {
  x: TEEPEE.x + Math.sin(TEEPEE.face) * 0.68,
  z: TEEPEE.z + Math.cos(TEEPEE.face) * 0.68,
};

/** Floor launch/landing point and the 3 elevated shelves of Ori's wall stand. */
const PERCH_FLOOR: Point = { x: -8.35, z: 5.34 };
const PERCH_STEPS: readonly [WayStep, WayStep, WayStep] = [
  { x: -8.81, y: 0.452, z: 5.33, jump: true },
  { x: -8.81, y: 0.852, z: 5.8, jump: true },
  { x: -8.75, y: 1.285, z: 5.48, jump: true },
];
/** Diagonal along the shelf (+Z / slightly +X) so Ori's hindquarters & tail stay far from the x = -9 wall. */
const PERCH_FACE = 0.36;

const SCRATCH_SPOT: Spot = { x: SCRATCHER.x - 0.54, z: SCRATCHER.z - 0.06, face: FACE.right };

export const ORI_SPOTS: readonly OriSpot[] = [
  { id: "teepee", x: TEEPEE.x, z: TEEPEE.z, face: TEEPEE.face, weight: 2.3, lasts: [16, 28] },
  { id: "perch", x: PERCH_STEPS[2].x, z: PERCH_STEPS[2].z, face: PERCH_FACE, weight: 2.0, lasts: [16, 26] },
  { id: "scratch", x: SCRATCH_SPOT.x, z: SCRATCH_SPOT.z, face: SCRATCH_SPOT.face, weight: 1.8, lasts: [7, 12] },
  { id: "roll", x: 0.65, z: -0.35, face: 0.55, weight: 2.1, lasts: [11, 18] },
  { id: "rug", x: -5.75, z: 2.05, face: 0.72, weight: 1.7, lasts: [12, 20] },
  { id: "food", x: -8.08, z: -2.96, face: FACE.left, weight: 1.5, lasts: [9, 15] },
  { id: "retro", x: 6.65, z: 2.35, face: FACE.right, weight: 1.2, lasts: [10, 16] },
  { id: "boss", x: -4.95, z: -2.42, face: -0.8, weight: 1.1, lasts: [10, 16] },
];

const CAT_SPEED = 1.04;

export class Ori {
  x = TEEPEE.x;
  y = 0;
  z = TEEPEE.z;
  face = TEEPEE.face;
  activity: OriActivity = "teepee";
  walking = false;
  jumping = false;
  jumpPitch = 0;
  path: WayStep[] = [];
  #jump: JumpArc | null = null;
  #now = 0;
  #until = 9;
  #goalFace = TEEPEE.face;
  #pettedUntil = -10;
  readonly #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
    this.#until = 7 + this.#random() * 4;
  }

  get petted(): boolean {
    return this.#now < this.#pettedUntil;
  }

  /** Direct Ori to any studio station on click or test. */
  goTo(target: OriActivity): string {
    this.#pettedUntil = this.#now + 3.2;
    if (!this.walking && !this.jumping && this.activity === target) {
      if (target === "teepee") return "Ori ronronea calientito metido dentro de su tipi con la cola recogida.";
      if (target === "scratch") return "Ori afila sus uñitas feliz en el poste de cabuya de su rascador.";
      if (target === "roll") return "Ori se da una rodadita feliz panza arriba en medio del estudio.";
      return "Ori vigila todo el estudio desde lo alto de su stand en la pared.";
    }
    const spot = ORI_SPOTS.find((s) => s.id === target)!;
    this.#routeTo(spot);
    if (target === "teepee") return "Llamaste a Ori a su tipi — ya va cruzando el estudio hacia su carpita.";
    if (target === "scratch") return "Ori va directo hacia la esquina delantera a estrenar las uñas en su rascador.";
    if (target === "roll") return "Ori va al centro del piso a tirarse panza arriba y pegarse una rodadita.";
    return "Ori va trotando a treparse por los escalones hasta su stand en la pared.";
  }

  /** Called when clicking the teepee to call Ori back to his tent bed. */
  goHome(): string {
    return this.goTo("teepee");
  }

  /** Called when clicking Ori directly. */
  pet(): string {
    this.#pettedUntil = this.#now + 3.5;
    if (this.jumping) return "¡Ori pega un brinco ágil entre sus repisas de la pared!";
    if (this.walking) return "Ori se acerca trotando con la colita arriba, te saluda y sigue patrullando el estudio.";
    switch (this.activity) {
      case "teepee":
        return "Ori ronronea calientito metido dentro de su tipi con la cola recogida.";
      case "scratch":
        return "Ori estira las patas delanteras y rasca con ganas su poste de sisal.";
      case "perch":
        return "Ori te mira relajado desde lo alto de su stand en la pared, dominando todo el estudio.";
      case "food":
        return "Ori come unas croquetas, toma agua de su fuente y te mira moviendo la cola.";
      case "roll":
      case "rug":
        return "Ori se rueda panza arriba en el piso mostrando la barriguita y ronroneando feliz.";
      case "retro":
        return "Ori está hipnotizado viendo los píxeles del televisor CRT retro y ronronea.";
      case "boss":
        return "Ori supervisa de cerca el escritorio del Showrunner. Aprobado por el jefe felino.";
    }
  }

  get labelEs(): string {
    if (this.jumping) return "Ori · saltando";
    if (this.walking) return "Ori · paseando";
    switch (this.activity) {
      case "teepee":
        return "Ori · en su tipi";
      case "scratch":
        return "Ori · rascando";
      case "perch":
        return "Ori · en su stand";
      case "food":
        return "Ori · comiendo";
      case "roll":
      case "rug":
        return "Ori · rodándose feliz";
      case "retro":
        return "Ori · viendo el CRT";
      case "boss":
        return "Ori · supervisando";
    }
  }

  tick(dt: number, still = false): void {
    if (still || dt <= 0) return;
    this.#now += dt;

    if (this.#jump) {
      this.#tickJump(dt);
      return;
    }

    if (!this.path.length) {
      this.walking = false;
      this.jumping = false;
      this.jumpPitch = 0;
      this.#turn(this.#goalFace, dt);
      if (this.#now >= this.#until) this.#pickNext();
      return;
    }

    const first = this.path[0]!;
    if (first.jump) {
      this.path.shift();
      this.#startJump(first);
      this.#tickJump(dt);
      return;
    }

    this.walking = true;
    this.jumping = false;
    this.jumpPitch = 0;
    let room = CAT_SPEED * dt;
    while (this.path.length) {
      const next = this.path[0]!;
      if (next.jump) {
        this.path.shift();
        this.#startJump(next);
        return;
      }
      const dx = next.x - this.x;
      const dz = next.z - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= room) {
        this.x = next.x;
        this.y = next.y;
        this.z = next.z;
        this.path.shift();
        room -= dist;
        continue;
      }
      this.x += (dx / dist) * room;
      this.z += (dz / dist) * room;
      this.#turn(Math.atan2(dx, dz), dt * 1.4);
      return;
    }
    this.walking = false;
  }

  #startJump(step: WayStep): void {
    const dy = step.y - this.y;
    this.#jump = {
      sx: this.x,
      sy: this.y,
      sz: this.z,
      tx: step.x,
      ty: step.y,
      tz: step.z,
      t: 0,
      dur: 0.34,
      pause: step.y > 0 && this.path.length > 0 && Boolean(this.path[0]?.jump) ? 0.12 : 0,
    };
    this.walking = true;
    this.jumping = true;
    this.jumpPitch = dy >= 0 ? -0.28 : 0.22;
  }

  #tickJump(dt: number): void {
    const j = this.#jump;
    if (!j) return;
    j.t += dt;
    const dx = j.tx - j.sx;
    const dz = j.tz - j.sz;
    if (Math.hypot(dx, dz) > 0.01) {
      this.#turn(Math.atan2(dx, dz), dt * 2.4);
    }
    if (j.t < j.dur) {
      const u = j.t / j.dur;
      this.x = j.sx + dx * u;
      this.z = j.sz + dz * u;
      this.y = j.sy + (j.ty - j.sy) * u + Math.sin(u * Math.PI) * 0.13;
      this.jumping = true;
      return;
    }
    this.x = j.tx;
    this.y = j.ty;
    this.z = j.tz;
    this.jumping = false;
    this.jumpPitch = 0;
    if (j.t < j.dur + j.pause) return;
    this.#jump = null;
  }

  #pickNext(): void {
    const candidates = ORI_SPOTS.filter((s) => s.id !== this.activity);
    // Rotate evenly across the whole studio rather than returning immediately to the same corner.
    let roll = this.#random() * candidates.reduce((sum, s) => sum + s.weight, 0);
    const chosen = candidates.find((s) => (roll -= s.weight) <= 0) ?? candidates[0]!;
    this.#routeTo(chosen);
  }

  #routeTo(chosen: OriSpot): void {
    this.#jump = null;
    this.jumping = false;
    this.jumpPitch = 0;

    const descent: WayStep[] = [];
    let fromFloor: Point = { x: this.x, z: this.z };

    if (this.y > 0.05) {
      if (this.y > 1.0) descent.push({ ...PERCH_STEPS[1] });
      if (this.y > 0.6) descent.push({ ...PERCH_STEPS[0] });
      descent.push({ x: PERCH_FLOOR.x, y: 0, z: PERCH_FLOOR.z, jump: true });
      fromFloor = PERCH_FLOOR;
    } else if (Math.hypot(this.x - TEEPEE.x, this.z - TEEPEE.z) < 0.32) {
      descent.push({ x: TEEPEE_DOOR.x, y: 0, z: TEEPEE_DOOR.z });
      fromFloor = TEEPEE_DOOR;
    }

    const goesToTeepee = chosen.id === "teepee";
    const goesToPerch = chosen.id === "perch";
    const toFloor: Point = goesToTeepee ? TEEPEE_DOOR : goesToPerch ? PERCH_FLOOR : { x: chosen.x, z: chosen.z };

    const middle =
      Math.hypot(fromFloor.x - toFloor.x, fromFloor.z - toFloor.z) < 0.04
        ? []
        : way(fromFloor, toFloor).map((p): WayStep => ({ x: p.x, y: 0, z: p.z }));

    const ascent: WayStep[] = goesToTeepee
      ? [{ x: TEEPEE.x, y: 0, z: TEEPEE.z }]
      : goesToPerch
        ? [{ ...PERCH_STEPS[0] }, { ...PERCH_STEPS[1] }, { ...PERCH_STEPS[2] }]
        : [];

    this.path = [...descent, ...middle, ...ascent];
    this.activity = chosen.id;
    this.#goalFace = chosen.face;
    this.walking = this.path.length > 0;
    const [minS, maxS] = chosen.lasts;
    this.#until = this.#now + this.path.length * 1.8 + minS + this.#random() * (maxS - minS);
  }

  #turn(target: number, dt: number): void {
    const off = Math.atan2(Math.sin(target - this.face), Math.cos(target - this.face));
    this.face += off * Math.min(1, dt * 10);
  }
}

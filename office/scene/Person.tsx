import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Mesh } from "three";
import { lookOf } from "../world/look.ts";
import { CRT_SCREEN, GAME, LOUNGE, SIT, type Seat } from "../world/plan.ts";
import { chairOf } from "../world/race.ts";
import { sideOf, waiting, type Place } from "../world/rally.ts";
import { beanbagPropOf, loungePropOf, type Actor, type World } from "../world/world.ts";
import { NO_RAYCAST } from "./fuse.ts";
import { atTable, grasp, onKnee, reach, stand, TURN, type Arm, type Pair } from "./limbs.ts";
import { BOOK, CONSOLE, GAMEPAD, KINDLE, SMARTPHONE } from "./people/parts.ts";
import type { Figure, Style } from "./people/style.ts";
import { Feet, hold, LEAN, meets, stroke } from "./tennis.ts";

/** What someone sits on, or null when standing. */
export function seatOf(a: Actor): Seat | "chair" | null {
  if (a.pose === "walk" || a.pose === "talk") return null;
  if (a.desk && Math.hypot(a.x - a.desk.sit.x, a.z - a.desk.sit.z) < 0.05) return "chair";
  return LOUNGE.find((s) => Math.hypot(a.x - s.x, a.z - s.z) < 0.05)?.seat ?? null;
}

const HEIGHT: Record<Seat | "chair", number> = { chair: 0.53, sofa: 0.47, armchair: 0.47, beanbag: 0.36, pouf: 0.47 };
const paceOf = ({ hip }: Style) => Math.min(12.5, 6.7 / hip);

export const topOf = (a: Actor, style: Style): number => {
  const seat = seatOf(a);
  return style.tall + 0.1 - (seat ? style.hip - HEIGHT[seat] - style.sit : 0);
};

const limit = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const mix = (a: number, b: number, part: number) => a + (b - a) * part;

function holds(f: Figure, what: Figure["book"], w: number, low: number) {
  const { y, z } = what.position;
  const size = what.scale.x;
  const [left, right] = ([0, 1] as const).map((i) => grasp(f, i, (i ? 1 : -1) * (w / 2) * size, y - low * size, z));
  return { arm: [left![0], right![0]] as Pair, out: [left![1], right![1]] as Pair, elbow: [left![2], right![2]] as Pair };
}

const GRIP = 0.055;
const OVER: Pair = [0.14, 0.85];

export function Person({
  actor,
  style,
  world,
  chosen,
  still,
  powerOut = false,
  onChoose,
  onHover,
}: {
  actor: Actor;
  style: Style;
  world: World;
  chosen: boolean;
  still: boolean;
  powerOut?: boolean;
  onChoose(): void;
  onHover(over: boolean): void;
}) {
  const { name, role, color } = actor;
  const figure = useMemo(() => style.build(lookOf(name, role), { role, color }), [style, name, role, color]);
  const [usual, spread] = useMemo(() => [figure.arms[1].rotation.z, style.hits[2] ?? figure.arms[1].rotation.z], [figure, style]);
  useEffect(() => {
    figure.root.traverse((o) => {
      if (o instanceof Mesh) o.raycast = NO_RAYCAST;
    });
    hold(figure, style, spread);
    steady.current = 0;
    return figure.letGo;
  }, [figure, style, spread]);
  const ring = useRef<Mesh>(null);
  const hit = useRef<Mesh>(null!);
  const [book, kindle, smartphone, console, gamepad] = useMemo(
    () => [
      holds(figure, figure.book, BOOK.w * 1.7, 0.03),
      holds(figure, figure.kindle, KINDLE.w * 0.94, 0.024),
      holds(figure, figure.smartphone, SMARTPHONE.w * 0.96, 0.02),
      holds(figure, figure.console, CONSOLE.w, 0.012),
      holds(figure, figure.gamepad, GAMEPAD.w * 0.92, 0.01),
    ],
    [figure],
  );
  const steady = useRef(0);
  const animClock = useRef(0);
  const sleepMix = useRef(0);
  const feet = useMemo(() => new Feet(), []);
  const away = useRef<Pair>([0, 0]);
  const pace = paceOf(style);
  const offset = useMemo(() => actor.name.length * 1.7 + actor.name.charCodeAt(actor.name.length - 1), [actor.name]);

  useFrame((_, delta) => {
    const a = actor;
    const f = figure;
    const dt = Math.min(delta, 0.05);
    sleepMix.current += ((powerOut ? 1 : 0) - sleepMix.current) * (still ? 1 : Math.min(1, dt * 6.5));
    if (Math.abs(sleepMix.current - (powerOut ? 1 : 0)) < 0.002) sleepMix.current = powerOut ? 1 : 0;
    const awake = 1 - sleepMix.current;
    if (!still) animClock.current += dt * awake;
    const t = (still ? 0 : animClock.current) + offset;
    const { rally, race } = world;
    const plays = a.pose === "table tennis";
    const seat = seatOf(a);
    const high = seat ? HEIGHT[seat] + style.sit : style.hip;
    const breath = Math.sin(t * 1.7);
    const step = Math.sin(t * pace);

    let arm: Pair = [0.04 + breath * 0.02, 0.04 - breath * 0.02];
    let elbow: Pair = [-0.18, -0.18];
    let leg: Pair = [0, 0];
    let knee: Pair = [0.03, 0.03];
    let nod = 0;
    let shake = Math.sin(t * 0.37) * 0.1;
    let lean = 0;
    let twist = 0;
    let lift = breath * 0.003;
    let rock = 0;
    let [side, back, going] = [0, 0, 0];
    let apart: Pair = [0, 0];
    let out: Pair = [-usual, usual];
    let turned: Pair = [0, 0];
    let sure = 0;
    let talks = a.pose === "talk";

    const cheer = (glad: number) => {
      const cheers = Math.sin(t * 13) * 0.12;
      arm = [mix(arm[0], -2.7 + cheers, glad), mix(arm[1], -2.7 + cheers, glad)];
      out = [mix(out[0], -spread - 0.25, glad), mix(out[1], spread + 0.25, glad)];
      elbow = [mix(elbow[0], -0.4, glad), mix(elbow[1], -0.4, glad)];
      turned = [mix(turned[0], 0, glad), mix(turned[1], 0, glad)];
    };
    const watch = (at: Place, most: number) => {
      const [dx, dz] = [at.x - a.x, at.z - a.z];
      const around = Math.atan2(dx, dz) - a.face;
      shake = limit(Math.atan2(Math.sin(around), Math.cos(around)), -most, most);
      return Math.atan2(style.eyes - style.hip + high - at.y, Math.hypot(dx, dz));
    };

    if (seat) {
      leg = [-1.5, -1.5];
      knee = style.dangles ? [0.35, 0.28] : [1.46, 1.46];
      arm = [-0.42, -0.42];
      elbow = [-0.95, -0.95];
      if (seat === "beanbag") [leg, knee] = [[-1.82, -1.74], style.dangles ? [0.3, 0.2] : [1.16, 1.0]];
      if (seat !== "chair" && seat !== "pouf") {
        lean = seat === "beanbag" ? -0.4 : -0.2;
        shake = Math.sin(t * 0.4) * 0.34;
        if (seat === "armchair") [leg, knee] = [[-1.5, -1.78], style.dangles ? [0.3, 0.2] : [1.4, 1.2]];
      }
    }

    switch (a.pose) {
      case "walk":
        arm = [step * 0.5, -step * 0.5];
        elbow = [-0.35 - Math.max(0, -step) * 0.4, -0.35 - Math.max(0, step) * 0.4];
        leg = [-step * 0.52, step * 0.52];
        knee = [0.08 + Math.max(0, Math.cos(t * pace)) * 0.85, 0.08 + Math.max(0, -Math.cos(t * pace)) * 0.85];
        lift = (Math.abs(Math.cos(t * pace)) * 0.0275 - 0.015) * style.hip;
        rock = step * style.rocks;
        lean = 0.05;
        twist = step * 0.09;
        shake = 0;
        break;
      case "type":
        arm = [-0.5 + Math.sin(t * 2.1) * 0.02, -0.5 + Math.sin(t * 1.7) * 0.02];
        elbow = [-1.2 + Math.sin(t * 15) * 0.05, -1.2 + Math.sin(t * 15 + 2) * 0.05];
        lean = 0.1;
        nod = 0.08 + Math.sin(t * 0.7) * 0.04;
        shake = Math.sin(t * 0.5) * 0.14;
        break;
      case "read":
        arm = [-0.62, -0.5 + Math.sin(t * 0.6) * 0.06];
        elbow = [-1.25, -1.1];
        lean = 0.07;
        nod = 0.2;
        shake = Math.sin(t * 0.9) * 0.13;
        break;
      case "think":
        arm = [-0.75, -0.5];
        elbow = [-2.15, -1.15];
        lean = 0.05;
        nod = 0.04 + Math.sin(t * 0.6) * 0.05;
        shake = 0.16;
        break;
      case "talk":
        arm = [-0.3 + Math.sin(t * 2.9) * 0.18, -0.24 + Math.sin(t * 2.2 + 1) * 0.16];
        elbow = [-1.2 + Math.sin(t * 3.7) * 0.32, -1.05 + Math.sin(t * 3.1 + 2) * 0.32];
        nod = Math.sin(t * 2.7) * 0.05;
        break;
      case "listen":
        nod = Math.max(0, Math.sin(t * 1.9)) * 0.1;
        shake = 0;
        if (a.bubble?.owner) [arm, elbow] = [[arm[0], -0.85], [elbow[0], -2.3]];
        break;
      case "chat":
      case "coffee": {
        const speaks = a.pose === "chat" && !still && !powerOut && world.chats(a, animClock.current);
        talks ||= speaks;
        const sip = speaks ? 0 : Math.max(0, Math.sin(t * 0.7) - 0.55) * 1.6;
        arm = [arm[0], -0.35 - sip * 0.55];
        elbow = [elbow[0], -1.35 - sip * 0.95];
        nod = -sip * 0.12;
        if (a.pose === "coffee") break;
        shake *= 0.6;
        if (speaks) [arm[0], elbow[0], nod] = [-0.3 + Math.sin(t * 2.9) * 0.18, -1.2 + Math.sin(t * 3.7) * 0.32, Math.sin(t * 2.7) * 0.05];
        else nod += Math.max(0, Math.sin(t * 1.9)) * 0.08;
        break;
      }
      case "book":
      case "console": {
        const activeProp = a.pose === "book" ? (loungePropOf(a, world) ?? "kindle") : (beanbagPropOf(a) ?? "snes");
        if (activeProp === "snes") {
          // Seated on a beanbag playing SNES on the Sony Trinitron CRT TV.
          ({ arm, out, elbow } = { arm: [...gamepad.arm], out: gamepad.out, elbow: [...gamepad.elbow] });
          twist = Math.sin(t * 1.45) * 0.075 + Math.sin(t * 3.1) * 0.03;
          elbow = [elbow[0] + Math.sin(t * 11) * 0.025, elbow[1] + Math.sin(t * 13 + 1.2) * 0.025];
          const down = watch(CRT_SCREEN, 0.55);
          shake += twist * 0.22;
          nod = limit(down - lean * 0.3, -0.06, 0.3);
        } else if (activeProp === "switch") {
          ({ arm, out, elbow } = { arm: [...console.arm], out: console.out, elbow: [...console.elbow] });
          twist = Math.sin(t * 1.3) * 0.06 + Math.sin(t * 2.8) * 0.025;
          elbow = [elbow[0] + Math.sin(t * 9) * 0.02, elbow[1] + Math.sin(t * 11 + 1) * 0.02];
          shake = twist * 0.5;
          nod = 0.38;
        } else if (activeProp === "phone") {
          ({ arm, out, elbow } = { arm: [...smartphone.arm], out: smartphone.out, elbow: [...smartphone.elbow] });
          shake = Math.sin(t * 0.85) * 0.035;
          nod = 0.4;
          f.page.visible = false;
          // Subtle thumb swipe scrolling Reels/feed every ~3.2s.
          const swipe = Math.max(0, Math.sin(t * 1.95) - 0.55) * 0.12;
          arm[1] -= swipe * 0.35;
          elbow[1] -= swipe * 0.65;
        } else if (activeProp === "kindle") {
          ({ arm, out, elbow } = { arm: [...kindle.arm], out: kindle.out, elbow: [...kindle.elbow] });
          shake = Math.sin(t * 1.05) * 0.045;
          nod = 0.38;
          f.page.visible = false;
          const tap = limit(((t % 10) - 8.8) / 0.55, 0, 1);
          const pulse = Math.sin(Math.PI * tap);
          arm[1] -= pulse * 0.045;
          elbow[1] -= pulse * 0.075;
        } else {
          ({ arm, out, elbow } = { arm: [...book.arm], out: book.out, elbow: [...book.elbow] });
          shake = Math.sin(t * 1.3) * 0.07;
          nod = 0.42;
          const turns = limit(((t % 11) - 9) / 0.9, 0, 1);
          f.page.visible = turns > 0 && turns < 1;
          f.page.rotation.z = BOOK.open + (Math.PI - 2 * BOOK.open) * turns * turns * (3 - 2 * turns);
          const hand = Math.sin(Math.PI * turns);
          arm[1] -= hand * 0.14;
          elbow[1] -= hand * 0.2;
        }
        break;
      }
      case "board game": {
        const chair = chairOf(a);
        apart = [-0.25, 0.25];
        back = atTable(f, GAME.r, apart[1]) - SIT;
        if (style.dangles) knee = [1.2, 1.2];
        lift = 0;
        lean = style.dangles ? -0.1 : OVER[0] + Math.max(0, Math.sin(t * 0.31)) * 0.12;
        const down = watch(race.eyes, 0.8);
        const glad = race.glad(chair);
        const hand = race.hand(chair);
        const it = hand && reach(f, a, high, back, { ...hand.at, y: hand.at.y + GRIP }, ...OVER);
        sure = hand?.sure ?? glad * 0.3;
        if (it) [lean, twist] = [mix(lean, it.lean, sure), TURN * sure];
        if (glad) lean = mix(lean, -0.12, glad);
        const [left, right] = ([0, 1] as const).map((i) => onKnee(f, i, apart[i], lean, twist)) as [Arm, Arm];
        const to = (i: 0 | 1 | 2 | 3): Pair => [left[i], it ? mix(right[i], it.arm[i], sure) : right[i]];
        [arm, out, elbow, turned] = [to(0), to(1), to(2), to(3)];
        if (glad) cheer(glad);
        nod = glad ? -0.1 : limit(down * 0.85 - lean * 0.3, -0.1, 0.65);
        break;
      }
      case "table tennis": {
        const move = still ? waiting(0) : rally.move(sideOf(a), animClock.current, (hit) => meets(f, style, spread, a, hit));
        sure = steady.current = move.plays ? Math.min(1, steady.current + dt * 2 * awake) : 0;
        const s = stroke(style, move);
        out = [out[0], spread];
        arm = [-0.35, s.arm];
        elbow = [-1.1, s.elbow];
        lean = LEAN;
        ({ lift, twist, side, back, to: going } = s);
        const ball = still ? null : rally.ball(animClock.current);
        shake = 0;
        nod = ball ? limit(watch(ball, 0.6) * 0.5, 0, 0.3) : 0.1;
        const glad = still || powerOut ? 0 : rally.glad(sideOf(a), animClock.current);
        if (!glad) break;
        cheer(glad);
        [lean, nod] = [mix(lean, 0.03, glad), mix(nod, -0.1, glad)];
        break;
      }
      case "window":
      case "board":
        arm = [0.12, 0.12];
        elbow = [-0.42, -0.42];
        nod = -0.06;
        break;
      default:
        break;
    }

    const baseEase = still ? 1 : 1 - Math.exp(-dt * 12);
    const motionEase = baseEase * awake;
    const exact = Math.max(motionEase, sure * awake);
    const to = (from: number, goal: number, by = exact) => from + (goal - from) * by;
    const quick = still ? 1 : (a.pose === "type" ? 0.4 : exact) * awake;
    f.body.position.y = to(f.body.position.y, high + lift);
    away.current = [to(away.current[0], side), to(away.current[1], back)];
    stand(f, a, ...away.current);
    if (!plays) steady.current = 0;
    if (plays) ({ leg, knee, apart } = feet.angles(f, style, a, going, back, still ? Infinity : delta * awake));
    else feet.leave();
    for (const i of [0, 1] as const) {
      f.arms[i].rotation.x = to(f.arms[i].rotation.x, arm[i]);
      f.arms[i].rotation.y = to(f.arms[i].rotation.y, turned[i]);
      f.arms[i].rotation.z = to(f.arms[i].rotation.z, out[i]);
      f.elbows[i].rotation.x += (elbow[i] - f.elbows[i].rotation.x) * quick;
      f.legs[i].rotation.x = to(f.legs[i].rotation.x, leg[i]);
      f.legs[i].rotation.z = to(f.legs[i].rotation.z, apart[i]);
      f.knees[i].rotation.x = to(f.knees[i].rotation.x, knee[i]);
    }
    f.body.rotation.z = to(f.body.rotation.z, rock);
    f.torso.rotation.set(to(f.torso.rotation.x, lean), to(f.torso.rotation.y, twist), 0);
    f.torso.scale.y = sure || sleepMix.current > 0.5 ? 1 : 1 + breath * 0.004 * awake;
    const headEase = still ? 1 : 1 - Math.exp(-dt * 9);
    const sleepNod = nod - lean * 0.7 + sleepMix.current * 0.16;
    f.head.rotation.set(
      f.head.rotation.x + (sleepNod - f.head.rotation.x) * headEase,
      to(f.head.rotation.y, shake - twist, motionEase),
      to(f.head.rotation.z, -rock * 0.6, motionEase),
    );
    f.face(t, { talks: talks && awake > 0.45, works: a.state === "working" && awake > 0.45, asleep: sleepMix.current });
    const heldProp =
      a.pose === "book" ? (loungePropOf(a, world) ?? "kindle") : a.pose === "console" ? (beanbagPropOf(a) ?? "snes") : null;
    f.mug.visible = a.pose === "coffee" || a.pose === "chat";
    f.book.visible = heldProp === "book";
    if (heldProp !== "book") f.page.visible = false;
    f.kindle.visible = heldProp === "kindle";
    f.smartphone.visible = heldProp === "phone";
    f.console.visible = heldProp === "switch";
    f.gamepad.visible = heldProp === "snes";
    f.paddle.visible = plays;
    f.phone.visible = a.pose === "listen" && a.bubble?.owner === true;
    hit.current.position.set(f.root.position.x, 0.86, f.root.position.z);
    ring.current?.position.set(f.root.position.x, 0.032, f.root.position.z);
  });

  const choose = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    e.stopPropagation();
    onChoose();
  };

  return (
    <>
      <primitive object={figure.root} />
      <mesh
        ref={hit}
        onClick={choose}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(true))}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(true))}
        onPointerOut={() => onHover(false)}
      >
        <cylinderGeometry args={[0.32, 0.34, 1.72, 8]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {chosen && (
        <mesh ref={ring} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.4, 0.425, 72]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.9} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

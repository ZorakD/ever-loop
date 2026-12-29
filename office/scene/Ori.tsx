import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import {
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Mesh,
  Path,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type Group,
} from "three";
import type { Ori } from "../world/ori.ts";
import { SCRATCHER, TEEPEE, WALL_PERCH } from "../world/plan.ts";
import { fuse, COLLIDER, LIVE, NO_RAYCAST } from "./fuse.ts";
import { Box, once, paint, Rod, type Finish, type Vec } from "./kit.tsx";

const HEATHER = "#585f68";
const SLEEVE = "#606770";
const TAN_TRIM = "#bd7e46";
const PINE = "#dfc9a6";
const OAK = "#c6a883";
const SISAL = "#ead8b1";
const SISAL_BAND = "#9a7548";
const BASE_DARK = "#242933";
const ACCENT_TRIM = "#cf7f3c";
const STRAP = "#282b30";
const SHERPA = "#f3efe6";
const FUR = "#15161b";

const UP = new Vector3(0, 1, 0);

const doubleCloth = (color: string) =>
  once(`teepee-2s ${color}`, () => {
    const m = paint(color, "cloth").clone();
    m.side = DoubleSide;
    return m;
  });

/** Lightweight low-poly straight cylinder between two 3D points (fuses into 1 draw call per material). */
function Pole({
  from,
  to,
  r,
  color,
  finish,
  sides = 8,
}: {
  from: Vec;
  to: Vec;
  r: number;
  color: string;
  finish?: Finish;
  sides?: number;
}) {
  const { mid, rot, geo } = useMemo(() => {
    const a = new Vector3(...from);
    const b = new Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const m: Vec = [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2];
    const e = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(UP, dir.normalize()));
    const rTuple: Vec = [e.x, e.y, e.z];
    const g = once(`ori-pole ${r} ${len.toFixed(4)} ${sides}`, () => new CylinderGeometry(r, r, len, sides));
    return { mid: m, rot: rTuple, geo: g };
  }, [from[0], from[1], from[2], to[0], to[1], to[2], r, sides]);

  return <mesh castShadow receiveShadow position={mid} rotation={rot} geometry={geo} material={paint(color, finish)} />;
}

/** Lightweight low-poly sphere for small cushions and cat anatomy (7-16x lighter than 32x22 Ball). */
function Puff({
  at = [0, 0, 0],
  r,
  color,
  finish,
  glow,
  seg = 12,
  scale,
  castShadow = true,
}: {
  at?: Vec;
  r: number;
  color: string;
  finish?: Finish;
  glow?: number;
  seg?: number;
  scale?: Vec;
  castShadow?: boolean;
}) {
  const rings = Math.max(6, Math.round(seg * 0.75));
  return (
    <mesh
      castShadow={castShadow}
      receiveShadow={castShadow}
      position={at}
      scale={scale}
      geometry={once(`ori-puff ${r} ${seg}`, () => new SphereGeometry(r, seg, rings))}
      material={paint(color, finish, glow)}
    />
  );
}

/**
 * Pure-code, ultra-low-poly procedural teepee modeled after Ori's 4-pole heather-grey tent.
 */
export function OriTeepee() {
  const y0 = 0.04;
  const y1 = 0.56;
  const b0 = 0.265;
  const b1 = 0.038;
  const dy = y1 - y0;
  const dz = b0 - b1;
  const slant = Math.hypot(dy, dz);
  const tilt = Math.atan2(dz, dy);

  const geos = useMemo(() => {
    const sideGeo = once("teepee-side-panel", () => {
      const s = new Shape();
      s.moveTo(-b0, 0);
      s.lineTo(b0, 0);
      s.lineTo(b1, slant);
      s.lineTo(-b1, slant);
      s.closePath();
      return new ShapeGeometry(s, 1);
    });

    const frontGeo = once("teepee-front-panel-lp", () => {
      const s = new Shape();
      s.moveTo(-b0, 0);
      s.lineTo(b0, 0);
      s.lineTo(b1, slant);
      s.lineTo(-b1, slant);
      s.closePath();
      const hole = new Path();
      hole.absellipse(0, 0.172, 0.132, 0.142, 0, Math.PI * 2, true, 0);
      s.holes.push(hole);
      return new ShapeGeometry(s, 20);
    });

    const ringGeo = once("teepee-door-ring-lp", () => {
      const s = new Shape();
      s.absellipse(0, 0.172, 0.146, 0.156, 0, Math.PI * 2, false, 0);
      const hole = new Path();
      hole.absellipse(0, 0.172, 0.129, 0.139, 0, Math.PI * 2, true, 0);
      s.holes.push(hole);
      return new ShapeGeometry(s, 20);
    });

    const hemGeo = once("teepee-bottom-hem", () => {
      const s = new Shape();
      s.moveTo(-b0, 0);
      s.lineTo(b0, 0);
      s.lineTo(b0 - 0.007, 0.016);
      s.lineTo(-b0 + 0.007, 0.016);
      s.closePath();
      return new ShapeGeometry(s, 1);
    });

    return { sideGeo, frontGeo, ringGeo, hemGeo };
  }, [b0, b1, slant]);

  const wallMat = doubleCloth(HEATHER);
  const trimMat = doubleCloth(TAN_TRIM);

  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ] as const;

  return (
    <group position={[TEEPEE.x, 0, TEEPEE.z]} rotation-y={TEEPEE.face}>
      <mesh position={[0, 0.4, 0]} userData={COLLIDER}>
        <cylinderGeometry args={[0.14, 0.35, 0.8, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      <Box at={[0, 0.012, 0]} size={[0.5, 0.028, 0.5]} color="#696e76" finish="cloth" round={0.014} />

      <group position={[0.075, 0.04, 0.035]}>
        <Puff at={[0, 0.012, 0.02]} r={0.095} scale={[1.25, 0.36, 1.15]} color={SHERPA} finish="cloth" seg={12} />
        <Puff at={[0.048, 0.02, -0.045]} r={0.082} scale={[1.1, 0.42, 1.2]} color={SHERPA} finish="cloth" seg={12} />
        <Puff at={[-0.035, 0.014, 0.065]} r={0.068} scale={[1.2, 0.32, 0.95]} color={SHERPA} finish="cloth" seg={10} />
      </group>

      <group position={[0, y0, b0]} rotation-x={-tilt}>
        <mesh geometry={geos.frontGeo} material={wallMat} castShadow receiveShadow />
        <mesh position={[0, 0, 0.0025]} geometry={geos.ringGeo} material={trimMat} />
        <mesh position={[0, 0, 0.002]} geometry={geos.hemGeo} material={trimMat} />
        <Box at={[0, 0.315, 0.0015]} size={[0.003, 0.24, 0.002]} color="#464c54" finish="cloth" round={0.001} castShadow={false} />
        <Box at={[0, 0.39, 0.003]} size={[0.046, 0.03, 0.004]} color="#87532d" finish="leather" round={0.004} castShadow={false} />
        <Box at={[0, 0.395, 0.006]} size={[0.02, 0.013, 0.002]} color="#231f1e" finish="matte" round={0.003} castShadow={false} />
      </group>

      {([Math.PI / 2, Math.PI, -Math.PI / 2] as const).map((ry) => (
        <group key={ry} rotation-y={ry}>
          <group position={[0, y0, b0]} rotation-x={-tilt}>
            <mesh geometry={geos.sideGeo} material={wallMat} castShadow receiveShadow />
            <mesh position={[0, 0, 0.002]} geometry={geos.hemGeo} material={trimMat} />
          </group>
        </group>
      ))}

      {corners.map(([sx, sz]) => {
        const foot: Vec = [sx * 0.287, 0.004, sz * 0.287];
        const sleeveBot: Vec = [sx * b0, y0, sz * b0];
        const cuffBotEnd: Vec = [sx * (b0 - 0.009), y0 + 0.02, sz * (b0 - 0.009)];
        const cuffTopStart: Vec = [sx * (b1 + 0.009), y1 - 0.02, sz * (b1 + 0.009)];
        const sleeveTop: Vec = [sx * b1, y1, sz * b1];
        const topTip: Vec = [-sx * 0.068 + sz * 0.014, 0.78, -sz * 0.068 - sx * 0.014];
        return (
          <group key={`${sx},${sz}`}>
            <Pole from={foot} to={sleeveBot} r={0.0135} color={PINE} finish="wood" />
            <Pole from={sleeveBot} to={cuffBotEnd} r={0.0215} color={TAN_TRIM} finish="cloth" />
            <Pole from={cuffBotEnd} to={cuffTopStart} r={0.0205} color={SLEEVE} finish="cloth" />
            <Pole from={cuffTopStart} to={sleeveTop} r={0.0195} color={TAN_TRIM} finish="cloth" />
            <Pole from={sleeveTop} to={topTip} r={0.0135} color={PINE} finish="wood" />
          </group>
        );
      })}

      <Rod at={[0, 0.598, 0]} r={0.036} top={0.033} h={0.034} color={STRAP} finish="cloth" sides={12} />
      <Pole from={[0.03, 0.616, 0.008]} to={[0.09, 0.628, 0.014]} r={0.0075} color={STRAP} finish="cloth" sides={6} />
      <Pole from={[0.03, 0.606, -0.008]} to={[0.086, 0.576, -0.012]} r={0.007} color={STRAP} finish="cloth" sides={6} />
    </group>
  );
}

/**
 * Pure-code low-poly 2-tier cat scratching tower + curved scratcher arch with high contrast against the oak floor.
 */
export function OriScratcher() {
  return (
    <group position={[SCRATCHER.x, 0, SCRATCHER.z]} rotation-y={SCRATCHER.face}>
      <mesh position={[0, 0.46, 0]} userData={COLLIDER}>
        <boxGeometry args={[0.56, 0.94, 0.64]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {/* High-contrast dark slate base + warm cognac/terracotta trim so it pops cleanly on the light wood floor */}
      <Box at={[0, 0, 0]} size={[0.46, 0.026, 0.56]} color={ACCENT_TRIM} finish="wood" round={0.016} />
      <Box at={[0, 0.02, 0]} size={[0.43, 0.02, 0.53]} color={BASE_DARK} finish="cloth" round={0.014} />

      {/* Tall main cream-sisal scratching column (0.80m) facing the room + Ori's approach side (+z local = -x world) */}
      <Rod at={[-0.06, 0.04, 0.12]} r={0.058} h={0.76} color={SISAL} finish="cloth" sides={10} />
      {[0.13, 0.25, 0.37, 0.49, 0.61, 0.72].map((y) => (
        <Rod key={y} at={[-0.06, y, 0.12]} r={0.0605} h={0.015} color={SISAL_BAND} finish="cloth" sides={10} />
      ))}

      {/* Top cushioned cat tower lookout disc + raised rim + bright dangling pom-pom & cyan bead */}
      <Rod at={[-0.06, 0.8, 0.12]} r={0.155} h={0.028} color={BASE_DARK} finish="cloth" sides={14} />
      <Rod at={[-0.06, 0.826, 0.12]} r={0.132} h={0.016} color={SHERPA} finish="cloth" sides={14} />
      <Box at={[-0.06, 0.804, 0.215]} size={[0.024, 0.016, 0.13]} color={ACCENT_TRIM} finish="wood" round={0.006} />
      <Rod at={[-0.06, 0.61, 0.27]} r={0.003} h={0.195} color={STRAP} finish="cloth" sides={5} />
      <Puff at={[-0.06, 0.675, 0.27]} r={0.015} color="#4ca3b5" finish="satin" seg={8} />
      <Puff at={[-0.06, 0.598, 0.27]} r={0.03} color="#e08a3c" finish="cloth" seg={8} />

      {/* Secondary mid-height sisal post (0.44m) + stepping disc */}
      <Rod at={[0.09, 0.04, -0.11]} r={0.048} h={0.4} color={SISAL} finish="cloth" sides={10} />
      {[0.14, 0.26, 0.37].map((y) => (
        <Rod key={y} at={[0.09, y, -0.11]} r={0.0505} h={0.014} color={SISAL_BAND} finish="cloth" sides={10} />
      ))}
      <Rod at={[0.09, 0.44, -0.11]} r={0.125} h={0.024} color={BASE_DARK} finish="cloth" sides={12} />
      <Rod at={[0.09, 0.462, -0.11]} r={0.098} h={0.012} color={ACCENT_TRIM} finish="cloth" sides={12} />

      {/* Curved wave scratcher arch mounted on the front half of the base */}
      <group position={[0.09, 0.04, 0.1]}>
        <Box at={[0, 0.034, -0.082]} size={[0.16, 0.032, 0.105]} color={ACCENT_TRIM} finish="matte" round={0.008} rotation-x={0.36} />
        <Box at={[0, 0.056, 0]} size={[0.16, 0.032, 0.105]} color={SISAL} finish="cloth" round={0.008} />
        <Box at={[0, 0.034, 0.082]} size={[0.16, 0.032, 0.105]} color={ACCENT_TRIM} finish="matte" round={0.008} rotation-x={-0.36} />
        <Box at={[-0.084, 0.018, 0]} size={[0.012, 0.054, 0.25]} color="#181c24" finish="satin" round={0.004} />
        <Box at={[0.084, 0.018, 0]} size={[0.012, 0.054, 0.25]} color="#181c24" finish="satin" round={0.004} />
      </group>
    </group>
  );
}

/**
 * Pure-code low-poly wall-mounted climbing steps + elevated cat lounge stand where Ori climbs & rests.
 */
export function OriWallPerch() {
  return (
    <group position={[WALL_PERCH.x, 0, WALL_PERCH.z]} rotation-y={WALL_PERCH.face}>
      <mesh position={[0, 0.88, 0.18]} userData={COLLIDER}>
        <boxGeometry args={[0.78, 1.08, 0.42]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {/* Two zig-zag floating climbing steps */}
      {(
        [
          [0.23, 0.42],
          [-0.24, 0.82],
        ] as const
      ).map(([x, y]) => (
        <group key={x}>
          <Box at={[x, y - 0.03, 0.012]} size={[0.22, 0.08, 0.022]} color={OAK} finish="wood" round={0.005} />
          <Box at={[x, y - 0.024, 0.11]} size={[0.028, 0.024, 0.18]} color={STRAP} finish="metal" round={0.004} />
          <Box at={[x, y, 0.13]} size={[0.24, 0.024, 0.24]} color={OAK} finish="wood" round={0.008} />
          <Box at={[x, y + 0.024, 0.135]} size={[0.2, 0.008, 0.2]} color={HEATHER} finish="cloth" round={0.006} />
        </group>
      ))}

      {/* Top elevated cat wall lounge stand with wooden side bolsters & plush cushion */}
      <Box at={[0.08, 1.18, 0.012]} size={[0.52, 0.13, 0.024]} color={OAK} finish="wood" round={0.006} />
      {([-0.08, 0.24] as const).map((bx) => (
        <Box key={bx} at={[bx, 1.195, 0.18]} size={[0.028, 0.026, 0.32]} color={STRAP} finish="metal" round={0.004} />
      ))}
      <Box at={[0.08, 1.22, 0.195]} size={[0.52, 0.028, 0.37]} color={OAK} finish="wood" round={0.01} />
      {([-0.166, 0.326] as const).map((sx) => (
        <Box key={sx} at={[sx, 1.248, 0.195]} size={[0.026, 0.052, 0.34]} color={OAK} finish="wood" round={0.01} />
      ))}
      <Box at={[0.08, 1.248, 0.2]} size={[0.45, 0.028, 0.31]} color="#696e76" finish="cloth" round={0.012} />
      <Puff at={[-0.07, 1.282, 0.19]} r={0.056} scale={[1.15, 0.38, 1.55]} color={SHERPA} finish="cloth" seg={10} />
    </group>
  );
}

const LEG_POS: ReadonlyArray<readonly [x: number, z: number, phase: number]> = [
  [-0.055, 0.1, 0],
  [0.055, 0.1, Math.PI],
  [-0.058, -0.1, Math.PI],
  [0.058, -0.1, 0],
];

const tailGeo = () =>
  once(
    "ori-tail-lp",
    () =>
      new TubeGeometry(
        new CatmullRomCurve3([
          new Vector3(0, 0, 0),
          new Vector3(0.03, 0.035, -0.095),
          new Vector3(0.05, 0.115, -0.135),
          new Vector3(0.02, 0.215, -0.11),
        ]),
        10,
        0.021,
        6,
      ),
  );

/**
 * Ori: pure-code articulated black cat with fused static joint sub-parts.
 * Curls his tail neatly inside his teepee so it never pokes through the tent walls,
 * stretches to scratch his sisal post, and leaps step-by-step onto his wall stand.
 */
export function OriCat({
  ori,
  still,
  powerOut = false,
  onClick,
  onHover,
}: {
  ori: Ori;
  still: boolean;
  powerOut?: boolean;
  onClick(): void;
  onHover(over: boolean): void;
}) {
  const root = useRef<Group>(null!);
  const body = useRef<Group>(null!);
  const head = useRef<Group>(null!);
  const tail = useRef<Group>(null!);
  const legs = useRef<Array<Group | null>>([null, null, null, null]);
  const eyes = useRef<Array<Group | null>>([null, null]);
  const standMix = useRef(0);
  const teepeeMix = useRef(1);
  const perchMix = useRef(0);
  const rollMix = useRef(0);
  const rollAngle = useRef(0);
  const pitchMix = useRef(0);
  const animClock = useRef(0);
  const sleepMix = useRef(0);

  useLayoutEffect(() => {
    tail.current.rotation.order = "YXZ";
    return fuse(root.current);
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    sleepMix.current += ((powerOut ? 1 : 0) - sleepMix.current) * (still ? 1 : Math.min(1, dt * 6.5));
    if (Math.abs(sleepMix.current - (powerOut ? 1 : 0)) < 0.002) sleepMix.current = powerOut ? 1 : 0;
    const awake = 1 - sleepMix.current;
    if (!still) animClock.current += dt * awake;
    const t = still ? 0 : animClock.current;
    root.current.position.set(ori.x, ori.y, ori.z);
    root.current.rotation.y = ori.face;

    const scratching = !ori.walking && !ori.jumping && ori.activity === "scratch";
    const rolling = !ori.walking && !ori.jumping && (ori.activity === "roll" || ori.activity === "rug");
    const inTeepee = ori.y < 0.05 && Math.hypot(ori.x - TEEPEE.x, ori.z - TEEPEE.z) < 0.27;
    const onWall = ori.y > 0.2;
    const wantsStand = ori.walking || ori.jumping || ori.activity === "food" || scratching ? 1 : 0;
    const ease = still ? 1 : 1 - Math.exp(-delta * 8);

    standMix.current += (wantsStand - standMix.current) * ease;
    teepeeMix.current += ((inTeepee ? 1 : 0) - teepeeMix.current) * ease;
    perchMix.current += ((onWall ? 1 : 0) - perchMix.current) * ease;
    rollMix.current += ((rolling ? 1 : 0) - rollMix.current) * ease;

    const s = standMix.current;
    const tc = teepeeMix.current;
    const pc = perchMix.current;
    const r = rollMix.current;

    // Playful belly-up "rodadita": Ori flops onto his side (~95°) and periodically rolls up to ~128° showing his belly.
    const wiggle = ori.petted ? 1 : !still ? Math.pow(Math.max(0, Math.sin(t * 0.82)), 2) : 0;
    const desiredRoll = r * (1.62 + wiggle * (0.3 + (!still ? Math.sin(t * 3.8) * 0.32 : 0)));
    rollAngle.current += (desiredRoll - rollAngle.current) * ease;
    const theta = rollAngle.current;

    const targetPitch = ori.jumping ? ori.jumpPitch : scratching ? -0.34 : 0;
    pitchMix.current += (targetPitch - pitchMix.current) * ease;

    const walkBounce = ori.walking && !ori.jumping && !still ? Math.abs(Math.sin(t * 11 * 2)) * 0.011 : 0;
    const breath = !still ? Math.sin(t * 2.1) * 0.003 : 0;
    const bedLift = !ori.walking && ori.activity === "teepee" ? 0.04 : 0;
    const scratchLift = scratching ? 0.035 : 0;
    const rollLift = r * (0.028 + Math.max(0, -Math.cos(theta)) * 0.042);

    body.current.position.set(0, bedLift + scratchLift + rollLift + 0.095 + s * 0.075 + walkBounce + breath, tc * 0.035);
    body.current.rotation.set(pitchMix.current, 0, theta);

    for (let i = 0; i < 4; i++) {
      const leg = legs.current[i];
      if (!leg) continue;
      const [, , ph] = LEG_POS[i]!;
      if (ori.jumping) {
        leg.rotation.x = i < 2 ? -0.65 : 0.65;
        leg.rotation.z = 0;
        leg.scale.y = 1;
      } else if (scratching && i < 2) {
        leg.rotation.x = -0.92 + (!still ? Math.sin(t * 13 + ph) * 0.36 : 0);
        leg.rotation.z = 0;
        leg.scale.y = 1.05;
      } else {
        const swing = ori.walking && !still ? Math.sin(t * 11 + ph) * 0.58 : 0;
        const loafTuck = (1 - s) * (i < 2 ? -1.15 : 1.15);
        const normalX = swing * s + loafTuck;
        const rollX =
          i < 2
            ? -0.45 + (!still ? wiggle * Math.sin(t * 5.4 + ph) * 0.28 : 0)
            : 0.38 + (!still ? wiggle * Math.sin(t * 4.1 + ph) * 0.22 : 0);
        leg.rotation.x = normalX * (1 - r) + rollX * r;
        const splay = i % 2 === 0 ? 0.26 : -0.26;
        leg.rotation.z = splay * r;
        const normalScale = 0.55 + 0.45 * s;
        const rollScale = i < 2 ? 0.78 : 0.88;
        leg.scale.y = normalScale * (1 - r) + rollScale * r;
      }
    }

    let nod = -0.04;
    let yaw = !still ? Math.sin(t * 0.7) * 0.15 : 0;
    let tilt = 0;
    if (scratching) {
      nod = -0.26;
      yaw = !still ? Math.sin(t * 2.2) * 0.08 : 0;
    } else if (rolling) {
      nod = -0.14;
      yaw = !still ? Math.sin(t * 1.3) * 0.18 : 0.12;
      // Counter-tilt neck slightly so Ori rests his cheek comfortably on the floor without dipping ears underground
      tilt = -Math.max(0, theta - 1.25) * 0.68;
    } else if (!ori.walking && ori.activity === "food") {
      nod = 0.52 + (!still ? Math.sin(t * 7.5) * 0.14 : 0);
      yaw = !still ? Math.sin(t * 1.4) * 0.08 : 0;
    } else if (!ori.walking && ori.activity === "teepee") {
      nod = 0.1;
      yaw = !still ? Math.sin(t * 0.45) * 0.08 : 0;
    } else if (!ori.walking && ori.activity === "perch") {
      nod = 0.12;
      yaw = !still ? Math.sin(t * 0.55) * 0.24 : 0;
    }
    if (ori.petted && !still && !rolling) {
      nod = -0.14;
      tilt = Math.sin(t * 8) * 0.18;
    }
    head.current.rotation.set(nod + sleepMix.current * 0.12, yaw * awake, tilt * awake);

    const sleepy = !ori.walking && (ori.activity === "teepee" || ori.activity === "perch" || rolling) && !ori.petted;
    const blinkCycle = t % 4.2;
    const blink = !still && blinkCycle < 0.16 ? Math.sin((blinkCycle / 0.16) * Math.PI) : 0;
    const normalOpen = sleepy ? 0.5 * (1 - blink) : Math.max(0.1, 1 - blink);
    const eyeOpen = normalOpen * awake + 0.06 * sleepMix.current;
    for (const eye of eyes.current) {
      if (eye) eye.scale.y = eyeOpen;
    }

    // Tail choreography:
    // - Inside teepee (tc): curls forward along left flank (+2.1 yaw) so 0% sticks out the tent back.
    // - On wall shelves/perch (pc): curls outward along the room-facing edge (-2.1 yaw) so 0% touches the wall.
    // - Rolling on floor (r): drapes low and swishes lazily.
    const curl = Math.min(1, tc + pc);
    const curlYaw = tc >= pc ? 2.1 : -2.1;
    const freePitch = ori.walking || ori.petted || scratching ? 0.92 : rolling ? -0.55 : 0.12;
    const wagSpeed = ori.petted ? 9.5 : ori.walking || scratching ? 5.2 : rolling ? 2.6 : 1.8;
    const freeYaw = !still ? Math.sin(t * wagSpeed) * (rolling ? 0.36 : 0.28) : 0;
    const targetTailPitch = freePitch * (1 - curl) + -1.14 * curl;
    const targetTailYaw = freeYaw * (1 - curl) + curlYaw * curl;
    tail.current.rotation.x += (targetTailPitch - tail.current.rotation.x) * ease * awake;
    tail.current.rotation.y += (targetTailYaw - tail.current.rotation.y) * ease * awake;
    tail.current.scale.setScalar(1 - 0.2 * curl);
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    e.stopPropagation();
    onClick();
  };

  useLayoutEffect(() => {
    body.current?.traverse((o) => {
      if (o instanceof Mesh) o.raycast = NO_RAYCAST;
    });
  }, []);

  return (
    <group ref={root} userData={LIVE}>
      <mesh
        position={[0, 0.18, 0]}
        userData={COLLIDER}
        onClick={handleClick}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(true))}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(true))}
        onPointerOut={() => onHover(false)}
      >
        <boxGeometry args={[0.44, 0.4, 0.54]} />
        <meshBasicMaterial visible={false} />
      </mesh>

      <group ref={body} position={[0, 0.12, 0]} userData={LIVE}>
        <Puff at={[0, 0.015, 0]} r={0.122} scale={[0.96, 0.84, 1.46]} color={FUR} finish="cloth" seg={14} />

        {LEG_POS.map(([lx, lz], i) => (
          <group key={i} ref={(g) => void (legs.current[i] = g)} position={[lx, -0.03, lz]} userData={LIVE}>
            <Puff at={[0, 0, 0]} r={0.027} color={FUR} finish="cloth" seg={8} />
            <Rod at={[0, -0.115, 0]} r={0.023} top={0.027} h={0.118} color={FUR} finish="cloth" sides={8} />
            <Puff at={[0, -0.12, 0.014]} r={0.025} scale={[0.92, 0.68, 1.25]} color={FUR} finish="cloth" seg={8} />
          </group>
        ))}

        <group ref={head} position={[0, 0.1, 0.145]} userData={LIVE}>
          <Puff at={[0, 0, 0]} r={0.096} scale={[1.05, 0.96, 1]} color={FUR} finish="cloth" seg={14} />
          <Rod at={[-0.06, 0.072, -0.005]} r={0.035} top={0.004} h={0.074} color={FUR} finish="cloth" rotation-z={0.22} sides={4} />
          <Rod at={[0.06, 0.072, -0.005]} r={0.035} top={0.004} h={0.074} color={FUR} finish="cloth" rotation-z={-0.22} sides={4} />
          <Rod at={[-0.058, 0.077, 0.011]} r={0.017} top={0.002} h={0.04} color="#6b4b53" finish="matte" rotation-z={0.22} sides={4} />
          <Rod at={[0.058, 0.077, 0.011]} r={0.017} top={0.002} h={0.04} color="#6b4b53" finish="matte" rotation-z={-0.22} sides={4} />
          {([-1, 1] as const).map((s, idx) => (
            <group key={s} ref={(g) => void (eyes.current[idx] = g)} position={[s * 0.035, 0.012, 0.084]} userData={LIVE}>
              <Puff at={[0, 0, 0]} r={0.0165} color="#b8e05c" glow={1.7} seg={8} castShadow={false} />
              <Puff at={[0, 0, 0.011]} r={0.0068} scale={[0.7, 1.2, 0.8]} color="#0b0c0f" seg={8} castShadow={false} />
            </group>
          ))}
          <Puff at={[0, -0.012, 0.094]} r={0.0095} color="#3a2f34" seg={8} castShadow={false} />
        </group>

        <group ref={tail} position={[0, 0.02, -0.155]} userData={LIVE}>
          <mesh castShadow receiveShadow geometry={tailGeo()} material={paint(FUR, "cloth")} />
        </group>
      </group>
    </group>
  );
}

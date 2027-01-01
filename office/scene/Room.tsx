import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Euler, Group, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry, Quaternion, Vector3, type Object3D } from "three";
import type { Role } from "../server/types.ts";
import type { BoardId } from "../world/designs.ts";
import { ROLE_COLORS } from "../world/look.ts";
import { DESKS, DOOR, FACE, FURNITURE as F, LOUNGE, ROOM, SCRATCHER, TEEPEE, WALL, WALL_PERCH, type Desk } from "../world/plan.ts";
import type { News } from "../world/stage.ts";
import { beanbagPropOf, loungePropOf, type World } from "../world/world.ts";
import { BoardGame } from "./BoardGame.tsx";
import { Board } from "./boards.tsx";
import { background, drawDesktop, painted, partsIn } from "./desktop.ts";
import { COLLIDER, fuse, LIVE, NO_RAYCAST } from "./fuse.ts";
import { Ball, Box, dice, drawn, Many, once, paint, Rod, Shell, Turned, Wire, type Vec } from "./kit.tsx";
import { StudioFloorLamps } from "./Lamps.tsx";
import { OriScratcher, OriTeepee, OriWallPerch } from "./Ori.tsx";

/** Things in the room that open something. */
export type Thing = "door" | "board" | "shelf" | "ideas" | "safe" | "phone" | "retro" | "ori" | "teepee" | "scratcher" | "perch";

const PLASTER = "#e9e6df";
const INK = "#24282f";
const OAK = "#c6a883";
const WALNUT = "#7b5a41";
const STEEL = "#b8bcc2";
const BRASS = "#c39a57";
const PAPER = "#f3f0ea";
const WOOL = "#cfc8bc";
const PETROL = "#2d4a52";
const COGNAC = "#96582f";
const LAMP = "#ffcf98";

const tint = (color: string, base: string, much: number) => `#${new Color(base).lerp(new Color(color), much).getHexString()}`;

// ---------------------------------------------------------------------------
// Floor and walls

const planks = () =>
  once("planks", () => {
    const random = dice(17);
    return drawn(1536, 1024, (c) => {
      c.scale(0.5, 0.5);
      const rows = 60;
      const h = 2048 / rows;
      for (let row = 0; row < rows; row++) {
        for (let x = -random() * 460; x < 3072; ) {
          const w = 330 + random() * 260;
          const shade = random();
          c.fillStyle = `rgb(${183 + shade * 17},${163 + shade * 17},${139 + shade * 17})`;
          c.fillRect(x, row * h, w, h);
          c.save();
          c.beginPath();
          c.rect(x, row * h, w, h);
          c.clip();
          for (let i = 0; i < 15; i++) {
            const y = (row + random()) * h;
            c.strokeStyle = `rgba(${random() < 0.65 ? "112,86,62" : "240,228,210"},${0.05 + random() * 0.1})`;
            c.lineWidth = 0.6 + random() * 1.8;
            c.beginPath();
            c.moveTo(x, y);
            c.bezierCurveTo(x + w * 0.3, y + (random() - 0.5) * 9, x + w * 0.7, y + (random() - 0.5) * 9, x + w, y + (random() - 0.5) * 5);
            c.stroke();
          }
          c.restore();
          c.fillStyle = "rgba(70,54,40,.32)";
          c.fillRect(x, row * h, 1.6, h);
          x += w;
        }
        c.fillStyle = "rgba(70,54,40,.28)";
        c.fillRect(0, row * h, 3072, 1.5);
      }
    });
  });

function Floor() {
  const [w, d] = [ROOM.right - ROOM.left, ROOM.front - ROOM.back];
  const [cx, cz] = [(ROOM.left + ROOM.right) / 2, (ROOM.back + ROOM.front) / 2];
  return (
    <>
      <Box at={[cx - 0.1, -0.2, cz - 0.1]} size={[w + 0.2, 0.19, d + 0.2]} color={INK} finish="satin" round={0.01} />
      <mesh position={[cx, 0, cz]} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshPhysicalMaterial map={planks()} roughness={0.5} clearcoat={0.12} clearcoatRoughness={0.4} />
      </mesh>
    </>
  );
}

/** Quiet wool, with a trace of the color of whoever works there. */
function Rug({ x, z, w, d, role }: { x: number; z: number; w: number; d: number; role: Role }) {
  return <Box at={[x, 0, z]} size={[w, 0.007, d]} color={tint(ROLE_COLORS[role], WOOL, 0.24)} finish="cloth" round={0} castShadow={false} />;
}

/** The walls are cut open like in an architect's drawing: dark where the cut goes through. */
function Walls() {
  const { left, right, back, front, height } = ROOM;
  const [cx, cz] = [(left + right) / 2, (back + front) / 2];
  const sill = 0.42;
  const top = 2.36;
  const windows = [{ from: -3.5, to: -1.4 }, { from: 1.35, to: 3.6 }] as const;
  const doorway = { from: DOOR.z - 0.55, to: DOOR.z + 0.55 };
  const glass = useMemo(() => new MeshPhysicalMaterial({ color: "#cfe0ea", transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false }), []);
  const piece = (from: number, to: number, y: number, h: number) => <Box key={`${from} ${y}`} at={[left - 0.1, y, (from + to) / 2]} size={[0.2, h, to - from]} color={PLASTER} round={0.002} />;
  return (
    <>
      <Box at={[cx, 0, back - 0.1]} size={[right - left, height, 0.2]} color={PLASTER} round={0.002} />
      <Box at={[cx - 0.1, height, back - 0.1]} size={[right - left + 0.2, 0.012, 0.2]} color={INK} round={0.002} />
      <Box at={[left - 0.1, height, cz]} size={[0.2, 0.012, front - back]} color={INK} round={0.002} />
      <Box at={[right + 0.006, 0, back - 0.1]} size={[0.012, height, 0.2]} color={INK} round={0.002} />
      <Box at={[left - 0.1, 0, front + 0.006]} size={[0.2, height, 0.012]} color={INK} round={0.002} />
      {piece(back - 0.2, windows[0].from, 0, height)}
      {piece(windows[0].to, windows[1].from, 0, height)}
      {piece(windows[1].to, doorway.from, 0, height)}
      {piece(doorway.from, doorway.to, 2.2, height - 2.2)}
      {piece(doorway.to, front, 0, height)}
      {windows.map(({ from, to }) => {
        const [middle, wide] = [(from + to) / 2, to - from];
        return (
          <group key={from}>
            {piece(from, to, 0, sill)}
            {piece(from, to, top, height - top)}
            <group position={[left - 0.1, sill, middle]}>
              {[0, top - sill - 0.045].map((y) => (
                <Box key={y} at={[0, y, 0]} size={[0.07, 0.045, wide]} color={INK} finish="satin" round={0.004} />
              ))}
              {[-0.5, -1 / 6, 1 / 6, 0.5].map((k) => (
                <Box key={k} at={[0, 0, k * (wide - 0.04)]} size={[0.07, top - sill, 0.04]} color={INK} finish="satin" round={0.004} />
              ))}
              <mesh position={[0, (top - sill) / 2, 0]} rotation-y={Math.PI / 2} material={glass}>
                <planeGeometry args={[wide, top - sill]} />
              </mesh>
              <Box at={[0.13, -0.03, 0]} size={[0.16, 0.03, wide + 0.06]} color={OAK} finish="wood" round={0.006} />
            </group>
          </group>
        );
      })}
      {/* A thin line where walls meet the floor. */}
      <Box at={[cx, 0, back + 0.008]} size={[right - left, 0.07, 0.016]} color={PAPER} finish="satin" round={0.003} castShadow={false} />
      <Slats />
    </>
  );
}

/** Oak slats behind the manager. Painted: real ones this thin make patterns from afar. */
const slats = () =>
  once("slats", () => {
    const random = dice(23);
    const texture = drawn(2080, 1024, (c) => {
      c.fillStyle = "#2f241c";
      c.fillRect(0, 0, 2080, 1024);
      for (let x = 0; x < 2080; x += 40) {
        const shade = random() * 16;
        const [r, g, b] = [186 + shade, 156 + shade, 119 + shade];
        const round = c.createLinearGradient(x + 6, 0, x + 34, 0);
        round.addColorStop(0, `rgb(${r * 0.72},${g * 0.7},${b * 0.68})`);
        round.addColorStop(0.25, `rgb(${r},${g},${b})`);
        round.addColorStop(0.8, `rgb(${r * 0.94},${g * 0.93},${b * 0.92})`);
        round.addColorStop(1, `rgb(${r * 0.6},${g * 0.58},${b * 0.56})`);
        c.fillStyle = round;
        c.fillRect(x + 6, 0, 28, 1024);
        for (let i = 0; i < 7; i++) {
          c.fillStyle = `rgba(104,76,50,${0.05 + random() * 0.09})`;
          c.fillRect(x + 7 + random() * 25, 0, 0.8 + random() * 1.4, 1024);
        }
      }
    });
    return new MeshPhysicalMaterial({ map: texture, roughness: 0.6 });
  });

function Slats() {
  return (
    <>
      <Box at={[-6.3, 0.07, ROOM.back]} size={[3.44, 2.42, 0.06]} color="#4a392c" finish="satin" round={0.004} />
      <mesh position={[-6.3, 1.28, ROOM.back + 0.061]} material={slats()} receiveShadow>
        <planeGeometry args={[3.42, 2.4]} />
      </mesh>
    </>
  );
}

function Door({ world, powerOut = false }: { world: World; powerOut?: boolean }) {
  const leaf = useRef<Group>(null!);
  useFrame((_, delta) => {
    if (powerOut) return;
    let near = false;
    for (const a of world.actors.values()) near ||= Math.hypot(a.x - ROOM.left, a.z - DOOR.z) < 1.5;
    leaf.current.rotation.y += ((near ? 1.75 : 0) - leaf.current.rotation.y) * Math.min(1, delta * 5);
  });
  return (
    <>
      <mesh position={[ROOM.left + 0.02, 1.12, DOOR.z]} userData={COLLIDER}>
        <boxGeometry args={[0.34, 2.3, 1.22]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <group position={[ROOM.left - 0.06, 0, DOOR.z - 0.54]} ref={leaf} userData={LIVE}>
        <Box at={[0, 0.01, 0.54]} size={[0.055, 2.17, 1.06]} color={OAK} finish="wood" round={0.006} />
        <Box at={[0.055, 0.86, 0.96]} size={[0.02, 0.44, 0.022]} color={INK} finish="metal" round={0.008} />
      </group>
    </>
  );
}

// ---------------------------------------------------------------------------
// Workplaces

function Chair({ desk, world, powerOut = false }: { desk: Desk; world: World; powerOut?: boolean }) {
  const seat = useRef<Group>(null!);
  const color = tint(ROLE_COLORS[desk.role], "#34373e", 0.16);
  useFrame((_, delta) => {
    if (powerOut) return;
    let face = desk.sit.face;
    for (const a of world.actors.values()) if (a.desk === desk && Math.hypot(a.x - desk.sit.x, a.z - desk.sit.z) < 0.05 && a.pose !== "talk") face = a.face;
    const off = Math.atan2(Math.sin(face - seat.current.rotation.y), Math.cos(face - seat.current.rotation.y));
    seat.current.rotation.y += off * Math.min(1, delta * 14);
  });
  return (
    <group position={[desk.sit.x, 0, desk.sit.z]}>
      {[0, Math.PI / 2].map((turn) => (
        <Box key={turn} at={[0, 0.02, 0]} size={[0.56, 0.026, 0.045]} color={STEEL} finish="metal" round={0.012} rotation-y={turn + 0.5} />
      ))}
      <Rod r={0.022} h={0.4} color={STEEL} finish="metal" />
      <group ref={seat} rotation-y={desk.sit.face} userData={LIVE}>
        <Box at={[0, 0.39, 0.01]} size={[0.46, 0.075, 0.45]} color={color} finish="cloth" round={0.036} />
        <Shell at={[0, 0.5, 0.05]} r={0.29} thick={0.05} h={0.3} reach={2.2} color={color} finish="cloth" rotation-x={0.1} />
        <Box at={[0, 0.4, -0.23]} size={[0.05, 0.16, 0.022]} color={INK} finish="satin" round={0.01} />
      </group>
    </group>
  );
}

/** The program someone works with, by role (dark Windows / Linux IDE, NLE timeline, or Studio dashboard). */
const program = (role: Role) =>
  once(`program ${role}`, () => {
    const random = dice(role.length * 7);
    const color = ROLE_COLORS[role];
    return painted(512, 320, (c) => {
      c.fillStyle = "#121822";
      c.fillRect(0, 0, 512, 320);
      c.fillStyle = "#0c1017";
      c.fillRect(0, 0, 104, 320);
      const line = (x: number, y: number, w: number, h: number, fill: string) => ((c.fillStyle = fill), c.beginPath(), c.roundRect(x, y, w, h, 3), c.fill());
      for (let i = 0; i < 8; i++) line(14, 22 + i * 26, 38 + random() * 42, 6, i === 1 ? "#4ca3b5" : "#3a4659");
      if (role === "developer" || role === "designer") {
        // Two-column script / NLE timeline blocks (Premiere / VS Code dark style)
        line(124, 20, 180, 12, "#e08a3c");
        for (let i = 0; i < 9; i++) {
          line(124, 48 + i * 18, 90 + random() * 60, 6, "#4ca3b5");
          line(292, 48 + i * 18, 110 + random() * 88, 6, "#b7c4d6");
        }
        // Bottom timeline tracks
        c.fillStyle = "#0e131b";
        c.fillRect(104, 226, 408, 94);
        line(120, 240, 150, 14, "#4ca3b5");
        line(278, 240, 190, 14, "#e08a3c");
        line(120, 262, 240, 14, "#5aa87c");
        line(156, 284, 290, 12, color);
      } else if (role === "tester") {
        // Creative direction / thumbnail & retention checklist dark view
        for (let i = 0; i < 8; i++) {
          line(126, 26 + i * 32, 13, 13, i === 5 ? "#e08a3c" : "#5fc088");
          line(152, 29 + i * 32, 120 + random() * 190, 7, "#9fb0c7");
        }
      } else {
        // Showrunner / Researcher dark workspace + metrics bars
        line(126, 26, 196, 13, "#eef3fa");
        for (let i = 0; i < 9; i++) line(126, 62 + i * 22, i % 4 === 3 ? 130 : 210 + random() * 130, 6, "#7e90a8");
        if (role === "manager") for (let i = 0; i < 6; i++) line(340 + i * 25, 256 - i * 20, 14, 30 + i * 20, i % 2 ? "#4ca3b5" : color);
      }
    });
  });

const DOTS = 800;

/** Their desktop with the program on it. */
const onScreen = (role: Role) =>
  once(`screen ${role}`, () => {
    const image = program(role);
    const show = (photo: HTMLImageElement | null) => (c: CanvasRenderingContext2D) => drawDesktop(c, photo, { image, parts: [{ x: 0, y: 0, w: image.width, h: image.height }] });
    const material = new MeshBasicMaterial({ map: drawn(DOTS, DOTS * 0.6, show(null)) });
    void background().then((photo) => {
      show(photo)((material.map!.image as HTMLCanvasElement).getContext("2d")!);
      material.map!.needsUpdate = true;
    });
    return material;
  });

const LOOKS_UP = 0.06;

/** A computer on a desk: whose it is, and the last picture they looked at. */
export interface Computer {
  name: string;
  picture: string | null;
}

/** For the screens of one desk. */
const OnDesk = createContext<{ picture: string | null; powerOut?: boolean; click?(): void; point?(at: boolean, obj?: Object3D): void }>({ picture: null });

/** A picture of any shape as it looks on a monitor: its upper part, as in a browser. */
function usePicture(src: string | null, shape: number): MeshBasicMaterial | null {
  const [shown, setShown] = useState<MeshBasicMaterial | null>(null);
  useEffect(() => {
    if (!src) return setShown(null);
    let current = true;
    const image = new Image();
    image.src = src;
    Promise.all([background(), image.decode()]).then(
      ([photo]) => {
        if (current) setShown(new MeshBasicMaterial({ map: drawn(DOTS, Math.round(DOTS / shape), (c) => drawDesktop(c, photo, { image, parts: partsIn(image) })) }));
      },
      () => {}, // the last one stays
    );
    return () => void (current = false);
  }, [src, shape]);
  useEffect(() => () => (shown?.map?.dispose(), shown?.dispose()), [shown]);
  return shown;
}

function Screen({ at, w = 0.62, on, role, turn = 0, second }: { at: Vec; w?: number; on: boolean; role: Role; turn?: number; /** Beside the main one: it never shows the picture. */ second?: boolean }) {
  const h = w * 0.6;
  const { picture, powerOut, click } = useContext(OnDesk);
  const real = usePicture(second ? null : picture, (w - 0.028) / (h - 0.028));
  return (
    <group position={at} rotation-y={turn} userData={LIVE}>
      {/* Matte dark PC monitor stand (angular base + sturdy dark column, no silver iMac aluminum) */}
      <Box at={[0, 0, 0.045]} size={[0.24, 0.011, 0.17]} color="#1d222b" finish="satin" round={0.003} />
      <Box at={[0, 0.011, 0.085]} size={[0.056, 0.22, 0.024]} color="#181c24" finish="satin" round={0.004} />
      <group position={[0, 0.12, 0]} rotation-x={LOOKS_UP}>
        <Box size={[w, h, 0.022]} color="#181c24" finish="satin" round={0.004} />
        <Box at={[0, h * 0.26, 0.011]} size={[w * 0.56, h * 0.44, 0.012]} color="#13171e" finish="satin" round={0.003} />
        <mesh position={[0, h / 2, -0.0114]} rotation-y={Math.PI} material={paint("#0a0d12", "gloss")} raycast={NO_RAYCAST}>
          <planeGeometry args={[w - 0.004, h - 0.004]} />
        </mesh>
        {!powerOut && (on || real || Boolean(click)) && (
          <mesh position={[0, h / 2, -0.0122]} rotation-y={Math.PI} material={real ?? onScreen(role)} userData={LIVE} raycast={NO_RAYCAST}>
            <planeGeometry args={[w - 0.022, h - 0.024]} />
          </mesh>
        )}
        {/* Subtle monitor power LED on bottom-right chin */}
        <Ball at={[-w / 2 + 0.032, 0.007, -0.012]} r={0.0035} color={on ? "#4ca3b5" : "#e08a3c"} glow={1.6} castShadow={false} />
      </group>
    </group>
  );
}

/** A soft pool of light. */
const pool = () =>
  once("pool", () => {
    const map = drawn(256, 256, (c) => {
      const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, "rgba(255,206,150,.85)");
      g.addColorStop(0.45, "rgba(255,190,125,.3)");
      g.addColorStop(1, "rgba(255,180,110,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    });
    return new MeshBasicMaterial({ map, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  });

/** On while someone works at the desk. */
function DeskLamp({ at, side, on }: { at: Vec; side: 1 | -1; on: boolean }) {
  return (
    <group position={at}>
      <Rod r={0.075} h={0.014} color={INK} finish="satin" />
      <Wire through={[[0, 0.01, 0], [0, 0.26, 0.01], [-side * 0.06, 0.4, 0], [-side * 0.24, 0.43, -0.02]]} r={0.006} color={INK} finish="satin" />
      <group position={[-side * 0.25, 0.375, -0.02]} rotation-z={side * 0.12}>
        <Turned line={[[0.082, 0], [0.076, 0.03], [0.052, 0.062], [0.02, 0.078], [0.001, 0.08]]} color={INK} finish="satin" />
        <mesh position-y={0.006} rotation-x={Math.PI / 2} material={on ? paint(LAMP, "matte", 5) : paint(PAPER)} userData={LIVE}>
          <circleGeometry args={[0.072, 28]} />
        </mesh>
      </group>
      {on && (
        <mesh position={[-side * 0.27, 0.004, -0.03]} rotation-x={-Math.PI / 2} material={pool()} userData={LIVE}>
          <planeGeometry args={[0.95, 0.6]} />
        </mesh>
      )}
    </group>
  );
}

/** Dark deskmat + mechanical RGB-accent keyboard + dark ergonomic PC mouse (no white Magic Keyboard/Mouse). */
const Keyboard = ({ x = 0 }: { x?: number }) => (
  <>
    <Box at={[x + 0.07, 0.747, -0.2]} size={[0.56, 0.003, 0.2]} color="#151922" finish="cloth" round={0.006} castShadow={false} />
    <Box at={[x, 0.75, -0.2]} size={[0.34, 0.016, 0.125]} color="#1b2029" finish="metal" round={0.004} />
    <Box at={[x, 0.766, -0.198]} size={[0.316, 0.007, 0.096]} color="#282f3c" finish="satin" round={0.002} />
    <Box at={[x, 0.752, -0.263]} size={[0.31, 0.003, 0.004]} color="#4ca3b5" glow={1.2} castShadow={false} />
    <Ball at={[x + 0.26, 0.759, -0.2]} r={0.025} color="#1f242e" finish="satin" scale={[0.92, 0.56, 1.52]} />
    <Box at={[x + 0.26, 0.771, -0.184]} size={[0.005, 0.005, 0.014]} color="#4ca3b5" glow={0.9} castShadow={false} />
  </>
);

/** Compact dark workstation PC tower tucked under each agent's desk. */
const PcTower = ({ x, accent, on }: { x: number; accent: string; on: boolean }) => (
  <group position={[x, 0, 0.06]}>
    <Box at={[0, 0.005, 0]} size={[0.19, 0.39, 0.41]} color="#181c24" finish="satin" round={0.008} />
    <Box at={[0, 0.025, -0.206]} size={[0.16, 0.34, 0.006]} color="#10131a" finish="matte" round={0.003} />
    <Box at={[-0.064, 0.045, -0.209]} size={[0.006, 0.29, 0.004]} color={on ? accent : "#4ca3b5"} glow={on ? 1.8 : 0.9} castShadow={false} />
    <Ball at={[0.055, 0.397, -0.16]} r={0.005} color="#e08a3c" glow={1.4} castShadow={false} />
  </group>
);

const Mug = ({ at, color }: { at: Vec; color: string }) => <Rod at={at} r={0.032} top={0.038} h={0.085} color={color} finish="gloss" />;

function Workplace({ desk, world, on, powerOut = false }: { desk: Desk; world: World; on: boolean; powerOut?: boolean }) {
  const { role } = desk;
  const color = ROLE_COLORS[role];
  const boss = role === "manager";
  const wide = boss ? 1.8 : 1.5;
  const { click, point } = useContext(OnDesk);
  const lit = on && !powerOut;
  const deskEvents = {
    onClick:
      click &&
      ((e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 4) return;
        e.stopPropagation();
        click();
      }),
    onPointerOver: point && ((e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), point(true, e.object))),
    onPointerMove: point && ((e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), point(true, e.object))),
    onPointerOut: point && ((e: ThreeEvent<PointerEvent>) => point(false, e.object)),
  };
  return (
    <>
      <Chair desk={desk} world={world} powerOut={powerOut} />
      {/* Built as seen by whoever sits there: they look towards +z. */}
      <group position={[desk.x, 0, desk.z]} rotation-y={desk.face} {...deskEvents}>
        {/* Collider sólido del escritorio + pantallas (sin mallas internas competidoras) */}
        {boss ? (
          <>
            <mesh position={[0, 0.37, 0]} userData={COLLIDER}>
              <boxGeometry args={[wide + 0.16, 0.76, 0.92]} />
              <meshBasicMaterial visible={false} />
            </mesh>
            <mesh position={[0.3, 1.0, 0.04]} userData={COLLIDER}>
              <boxGeometry args={[1.26, 0.56, 0.86]} />
              <meshBasicMaterial visible={false} />
            </mesh>
          </>
        ) : (
          <mesh position={[0, 0.63, 0]} userData={COLLIDER}>
            <boxGeometry args={[wide + 0.16, 1.26, 0.92]} />
            <meshBasicMaterial visible={false} />
          </mesh>
        )}
        <Box at={[0, 0.715, 0]} size={[wide, 0.032, 0.74]} color={boss ? WALNUT : role === "designer" ? PAPER : OAK} finish={role === "designer" ? "satin" : "wood"} round={0.01} />
        {[-1, 1].map((s) => (
          <group key={s} position={[s * (wide / 2 - 0.12), 0, 0]}>
            {[-0.3, 0.3].map((z) => (
              <Box key={z} at={[0, 0, z]} size={[0.026, 0.715, 0.026]} color={INK} finish="satin" round={0.004} />
            ))}
            <Box at={[0, 0.689, 0]} size={[0.026, 0.026, 0.62]} color={INK} finish="satin" round={0.004} />
          </group>
        ))}
        {boss && <Box at={[0, 0.36, 0.33]} size={[1.52, 0.355, 0.02]} color={WALNUT} finish="wood" round={0.004} />}
        <PcTower x={wide / 2 - 0.27} accent={color} on={lit} />
        <DeskLamp at={[boss ? -0.72 : role === "tester" ? 0.62 : -0.62, 0.747, 0.2]} side={role === "tester" ? 1 : -1} on={lit} />
        {boss && (
          <>
            <Screen at={[0.26, 0.747, 0.14]} w={0.6} on={on} role={role} turn={0.12} />
            <Keyboard x={0.16} />
            <Box at={[-0.34, 0.747, -0.14]} size={[0.21, 0.018, 0.29]} color={INK} finish="leather" round={0.006} rotation-y={0.12} />
            <Mug at={[0.74, 0.747, -0.05]} color={PAPER} />
          </>
        )}
        {role === "researcher" && (
          <>
            <Screen at={[-0.14, 0.747, 0.16]} w={0.62} on={on} role={role} turn={-0.06} />
            <Screen at={[0.42, 0.747, 0.1]} w={0.42} on={on} role={role} turn={0.3} second />
            <Keyboard x={-0.1} />
            {(["#4a5a6a", "#b58a4a", "#e4ddd0", "#8a4a42"] as const).map((c, i) => (
              <Box key={c} at={[-0.6, 0.747 + i * 0.032, 0.12]} size={[0.22 - i * 0.012, 0.032, 0.16]} color={c} finish="cloth" round={0.004} rotation-y={i * 0.16 - 0.22} />
            ))}
            <Box at={[0.38, 0.747, -0.16]} size={[0.21, 0.004, 0.28]} color={PAPER} round={0.001} rotation-y={-0.14} />
            <Box at={[0.41, 0.751, -0.14]} size={[0.21, 0.004, 0.28]} color="#ffffff" round={0.001} rotation-y={0.08} />
          </>
        )}
        {role === "designer" && (
          <>
            <Screen at={[-0.12, 0.747, 0.18]} w={0.68} on={on} role={role} />
            <Keyboard x={-0.1} />
            {/* Interfaz de audio + Micrófono dinámico en brazo articulado para guion y Voice Over */}
            <Box at={[0.38, 0.747, 0.12]} size={[0.16, 0.048, 0.13]} color="#1f242d" finish="metal" round={0.008} />
            <Ball at={[0.35, 0.798, 0.12]} r={0.014} color="#4ca3b5" glow={1.4} castShadow={false} />
            <Wire through={[[0.58, 0.747, 0.22], [0.58, 1.04, 0.16], [0.36, 1.12, 0.02], [0.24, 0.96, -0.08]]} r={0.009} color={INK} finish="metal" />
            <Rod at={[0.23, 0.92, -0.09]} r={0.028} h={0.09} color="#1b1e24" finish="metal" rotation-x={0.9} sides={18} />
            <Rod at={[0.23, 0.955, -0.135]} r={0.03} h={0.026} color="#b8465e" finish="cloth" rotation-x={0.9} sides={18} />
            {/* Fichas de los 7 Pilares */}
            {([["#e08a3c", 0], ["#4ca3b5", 1], ["#5aa87c", 2], ["#9068bb", 3]] as const).map(([c, i]) => (
              <Box key={c} at={[0.42 + (i % 2) * 0.12, 0.747, -0.08 - Math.floor(i / 2) * 0.14]} size={[0.095, 0.006, 0.12]} color={c} round={0.002} rotation-y={0.05 * i - 0.06} />
            ))}
          </>
        )}
        {role === "tester" && (
          <>
            <Screen at={[-0.14, 0.747, 0.16]} w={0.62} on={on} role={role} turn={-0.05} />
            <Keyboard x={-0.12} />
            {/* Previews verticales de Reels (Oiga esto) */}
            {[0.3, 0.42].map((x, i) => (
              <group key={x} position={[x, 0.747, -0.1]} rotation-y={0.08 - i * 0.1}>
                <Box size={[0.078, 0.01, 0.158]} color={INK} finish="gloss" round={0.004} />
                <mesh visible={!powerOut} position-y={0.0106} rotation-x={-Math.PI / 2} material={onScreen("designer")} userData={LIVE}>
                  <planeGeometry args={[0.07, 0.148]} />
                </mesh>
              </group>
            ))}
            {/* Cámara mirrorless con lente sobre mini trípode en la estación de Dirección Creativa */}
            <group position={[0.52, 0.747, 0.14]} rotation-y={-0.45}>
              <Rod at={[0, 0, 0]} r={0.045} top={0.018} h={0.07} color={INK} finish="metal" sides={12} />
              <Box at={[0, 0.07, 0]} size={[0.13, 0.085, 0.065]} color="#1c1f26" finish="satin" round={0.01} />
              <Box at={[-0.035, 0.155, 0]} size={[0.05, 0.024, 0.048]} color="#1c1f26" finish="satin" round={0.006} />
              <Rod at={[0, 0.11, -0.065]} r={0.034} h={0.075} color="#14161b" finish="metal" rotation-x={Math.PI / 2} sides={20} />
              <Rod at={[0, 0.11, -0.038]} r={0.036} h={0.008} color="#e08a3c" finish="metal" rotation-x={Math.PI / 2} sides={20} />
            </group>
            <Box at={[-0.58, 0.747, -0.06]} size={[0.18, 0.009, 0.25]} color={STEEL} finish="metal" round={0.004} />
          </>
        )}
      </group>
    </>
  );
}

// ---------------------------------------------------------------------------
// Plants

/** One leaf, from its stalk at the origin upwards. It bends towards +z. */
const leaf = (slim: number): BufferGeometry =>
  once(`leaf ${slim}`, () => {
    const g = new PlaneGeometry(1, 1, 6, 10);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) + 0.5;
      const wide = Math.pow(Math.sin(Math.PI * Math.min(0.985, Math.pow(t, 0.82) + 0.012)), 0.78) * slim;
      const x = p.getX(i) * wide;
      p.setXYZ(i, x, t * (1 - t * 0.14), t * t * 0.34 + Math.abs(x) * 0.42);
    }
    g.computeVertexNormals();
    return g;
  });

function leaves(count: number, seed: number, place: (i: number, random: () => number) => { at: Vector3; around: number; down: number; long: number }, greens: readonly string[]): Array<{ m: Matrix4; color: string }> {
  const random = dice(seed);
  return Array.from({ length: count }, (_, i) => {
    const { at, around, down, long } = place(i, random);
    const turn = new Quaternion().setFromEuler(new Euler(down, around, 0, "YXZ"));
    return { m: new Matrix4().compose(at, turn, new Vector3(long, long, long)), color: greens[Math.floor(random() * greens.length)]! };
  });
}

const GREENS = ["#3f6b4a", "#355c41", "#4c7a54", "#5a8659"];
const OLIVES = ["#71856a", "#5f7558", "#87977a", "#667d63"];

const Pot = ({ r, h, color }: { r: number; h: number; color: string }) => <Turned line={[[0.001, 0], [r * 0.72, 0.002], [r * 0.82, h * 0.2], [r, h * 0.8], [r, h], [r * 0.9, h], [r * 0.88, h * 0.9], [0.001, h * 0.89]]} color={color} finish="matte" />;

/** Big leaves on a stem. */
function Fig({ at, tall = 1.7, seed = 3 }: { at: Vec; tall?: number; seed?: number }) {
  const things = useMemo(
    () =>
      leaves(30, seed, (i, random) => {
        const k = i / 30;
        const around = i * 2.4 + random() * 0.5;
        return { at: new Vector3(Math.sin(around) * 0.03, 0.62 + k * (tall - 0.78), Math.cos(around) * 0.03), around, down: 1.25 - k * 0.95 + random() * 0.2, long: 0.4 - k * 0.13 + random() * 0.05 };
      }, GREENS),
    [seed, tall],
  );
  return (
    <group position={at}>
      <Pot r={0.24} h={0.4} color="#d6d0c5" />
      <Rod at={[0, 0.34, 0]} r={0.018} top={0.01} h={tall - 0.5} color="#6b5442" />
      <Many geometry={leaf(0.62)} things={things} finish="satin" sides receiveShadow={false} />
    </group>
  );
}

/** A small tree with a light crown. */
function Olive({ at, seed = 8 }: { at: Vec; seed?: number }) {
  const things = useMemo(
    () =>
      leaves(420, seed, (_, random) => {
        const around = random() * Math.PI * 2;
        const up = Math.acos(1 - random() * 1.8);
        const r = 0.24 + random() * 0.3;
        return { at: new Vector3(Math.sin(up) * Math.sin(around) * r, 1.48 + Math.cos(up) * r * 1.06, Math.sin(up) * Math.cos(around) * r), around: around + random() - 0.5, down: up * 0.8 + random() * 0.7, long: 0.13 + random() * 0.07 };
      }, OLIVES),
    [seed],
  );
  return (
    <group position={at}>
      <Pot r={0.27} h={0.46} color="#5b5f63" />
      <Wire through={[[0, 0.36, 0], [0.03, 0.75, 0.02], [-0.02, 1.1, 0], [0.02, 1.55, 0.01]]} r={0.022} color="#7d6a55" />
      <Wire through={[[-0.01, 1.05, 0], [0.12, 1.3, 0.05], [0.22, 1.55, 0.08]]} r={0.011} color="#7d6a55" />
      <Wire through={[[-0.01, 1.0, 0], [-0.14, 1.28, -0.04], [-0.2, 1.52, -0.1]]} r={0.011} color="#7d6a55" />
      <Many geometry={leaf(0.34)} things={things} finish="satin" sides receiveShadow={false} />
    </group>
  );
}

/** For shelves and tables. */
function Fern({ at, size = 1, seed = 4 }: { at: Vec; size?: number; seed?: number }) {
  const things = useMemo(() => leaves(34, seed, (i, random) => ({ at: new Vector3(0, 0.15, 0), around: i * 2.4, down: 0.35 + random() * 1.2, long: 0.2 + random() * 0.12 }), GREENS), [seed]);
  return (
    <group position={at} scale={size}>
      <Pot r={0.09} h={0.17} color={PAPER} />
      <Many geometry={leaf(0.3)} things={things} finish="satin" sides receiveShadow={false} />
    </group>
  );
}

// ---------------------------------------------------------------------------
// The shelf, the lounge and the rest

const SPINES = ["#e6dfd2", "#c8bda9", "#2f3a44", "#5b6b74", "#a86a45", "#d9c3a0", "#7f8b7c", "#8a4038", "#efe9dd", "#404046", "#b99a5b"];
const LEVELS = [0.09, 0.55, 1.01, 1.47];

function Books() {
  const things = useMemo(() => {
    const random = dice(23);
    const list: Array<{ m: Matrix4; color: string }> = [];
    for (const [level, y] of LEVELS.entries()) {
      for (let bay = 0; bay < 4; bay++) {
        const from = -3.32 + bay * 1.675;
        // Books in one part of each bay, and air in the rest.
        const full = 0.55 + random() * 0.75;
        const start = random() < 0.5 ? from : from + 1.56 - full;
        for (let x = start; x < start + full; ) {
          const w = 0.024 + random() * 0.034;
          const h = 0.23 + random() * 0.12;
          const d = 0.2 + random() * 0.05;
          const color = SPINES[Math.floor(random() * random() * 1.3 * SPINES.length) % SPINES.length]!;
          if (!(level === 1 && bay === 2)) list.push({ m: new Matrix4().makeScale(w - 0.003, h, d).setPosition(x + w / 2, y + h / 2, 0.02), color });
          x += w;
        }
      }
    }
    return list;
  }, []);
  return <Many geometry={once("book", () => new BoxGeometry(1, 1, 1))} things={things} finish="matte" />;
}

function Shelf() {
  return (
    <group position={[F.shelf.x, 0, F.shelf.z]}>
      {/* Volumen continuo clicable para que los huecos entre libros y repisas nunca pierdan el hover ni el clic */}
      <mesh position={[0, 1.15, 0.03]} userData={COLLIDER}>
        <boxGeometry args={[7.0, 2.36, 0.56]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {[0.05, 0.51, 0.97, 1.43, 1.89].map((y) => (
        <Box key={y} at={[0, y, 0]} size={[6.8, 0.036, 0.36]} color={OAK} finish="wood" round={0.004} />
      ))}
      {[-3.38, -1.69, 0, 1.69, 3.38].map((x) => (
        <Box key={x} at={[x, 0, 0]} size={[0.022, 1.92, 0.34]} color={INK} finish="satin" round={0.003} />
      ))}
      {/* Light under the boards. */}
      {[0.505, 0.965, 1.425, 1.885].map((y) => (
        <Box key={y} at={[0, y, -0.14]} size={[6.7, 0.005, 0.012]} color={LAMP} glow={2.6} round={0} castShadow={false} />
      ))}
      <Books />
      <Turned at={[0.55, 0.546, 0]} line={[[0.001, 0], [0.05, 0], [0.09, 0.09], [0.05, 0.2], [0.03, 0.25], [0.042, 0.28]]} color="#a86a45" finish="matte" />
      <Ball at={[1.05, 0.66, 0]} r={0.11} color={INK} finish="gloss" />
      <Box at={[-2.55, 1.926, 0.02]} size={[0.34, 0.03, 0.24]} color="#e6dfd2" round={0.003} />
      <Box at={[-2.54, 1.956, 0.02]} size={[0.3, 0.03, 0.22]} color="#2f3a44" round={0.003} rotation-y={0.1} />
      <Fern at={[-1.3, 1.926, 0.02]} size={1.25} />
      <Turned at={[1.9, 1.926, 0]} line={[[0.001, 0], [0.06, 0], [0.1, 0.12], [0.085, 0.26], [0.035, 0.36], [0.04, 0.4]]} color={PETROL} finish="gloss" />
      <Turned at={[2.2, 1.926, 0.03]} line={[[0.001, 0], [0.05, 0], [0.075, 0.06], [0.06, 0.13], [0.066, 0.15]]} color="#d6d0c5" finish="matte" />
      <Fern at={[0.45, 1.926, 0.02]} size={1.05} seed={29} />
      {/* Consolas y colección gamer en la estantería */}
      <group position={[0.18, 0.546, 0.02]}>
        {/* Consola retro gris con detalles morados (estilo SNES) */}
        <Box at={[0, 0, 0]} size={[0.26, 0.065, 0.2]} color="#c9c6be" finish="satin" round={0.008} />
        <Box at={[-0.04, 0.065, 0.02]} size={[0.12, 0.014, 0.05]} color="#8f8b82" round={0.003} />
        <Box at={[0.06, 0.065, -0.02]} size={[0.04, 0.012, 0.04]} color="#7e63b8" round={0.003} />
        <Box at={[0.06, 0.065, 0.04]} size={[0.04, 0.012, 0.04]} color="#9d85d1" round={0.003} />
        {/* Cartuchos retro de colores */}
        {["#b8465e", "#4ca3b5", "#e08a3c"].map((c, i) => (
          <Box key={c} at={[-0.22 - i * 0.032, 0, 0]} size={[0.024, 0.13, 0.11]} color={c} finish="satin" round={0.003} />
        ))}
      </group>
      {/* Consola vertical moderna (estilo PS5) con línea de luz cian */}
      <group position={[2.85, 1.926, 0.02]}>
        <Box at={[0, 0, 0]} size={[0.09, 0.34, 0.22]} color={INK} finish="gloss" round={0.012} />
        <Box at={[-0.048, 0.005, 0]} size={[0.014, 0.35, 0.23]} color={PAPER} finish="satin" round={0.006} />
        <Box at={[0.048, 0.005, 0]} size={[0.014, 0.35, 0.23]} color={PAPER} finish="satin" round={0.006} />
        <Box at={[0, 0.06, 0.108]} size={[0.008, 0.24, 0.005]} color="#4ca3b5" glow={2.2} round={0} castShadow={false} />
      </group>
    </group>
  );
}

/** Oak tambour fluting on the coffee bar: power-of-two mipmapped + 16x anisotropic texture so grazing angles never moiré. */
const counterFlutes = () =>
  once("counter-flutes", () => {
    const random = dice(31);
    const W = 2048;
    const H = 512;
    const count = 36;
    const step = W / count;
    const texture = drawn(W, H, (c) => {
      c.fillStyle = "#3a2a1e";
      c.fillRect(0, 0, W, H);
      for (let i = 0; i < count; i++) {
        const x0 = i * step;
        const pad = step * 0.085;
        const w = step - pad * 2;
        const shade = (random() - 0.5) * 12;
        const [r, g, b] = [196 + shade, 166 + shade, 129 + shade];
        const grad = c.createLinearGradient(x0 + pad, 0, x0 + pad + w, 0);
        grad.addColorStop(0, `rgb(${Math.round(r * 0.74)},${Math.round(g * 0.72)},${Math.round(b * 0.7)})`);
        grad.addColorStop(0.28, `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`);
        grad.addColorStop(0.72, `rgb(${Math.round(r * 0.95)},${Math.round(g * 0.94)},${Math.round(b * 0.92)})`);
        grad.addColorStop(1, `rgb(${Math.round(r * 0.66)},${Math.round(g * 0.64)},${Math.round(b * 0.62)})`);
        c.fillStyle = grad;
        c.fillRect(x0 + pad, 0, w, H);
        for (let k = 0; k < 5; k++) {
          c.fillStyle = `rgba(98,70,46,${0.04 + random() * 0.07})`;
          c.fillRect(x0 + pad + random() * (w - 2), 0, 1 + random() * 1.4, H);
        }
      }
    });
    texture.anisotropy = 16;
    return new MeshPhysicalMaterial({ map: texture, roughness: 0.54 });
  });

function Lounge({ world }: { world: World }) {
  const tableSwitch = useRef<Group>(null!);
  useFrame(() => {
    let taken = false;
    for (const a of world.actors.values()) {
      if (loungePropOf(a, world) === "switch") {
        taken = true;
        break;
      }
    }
    tableSwitch.current.visible = !taken;
  });
  return (
    <>
      <Rod at={[-4.7, 0, 2.45]} r={2.25} h={0.02} color="#d8d1c4" finish="cloth" sides={48} castShadow={false} />
      <Rod at={[-4.7, 0.004, 2.45]} r={1.98} h={0.02} color="#c4bbab" finish="cloth" sides={48} castShadow={false} />
      <group position={[F.sofa.x, 0, F.sofa.z]}>
        {[-1.25, 1.25].flatMap((x) => [-0.26, 0.32].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.014} h={0.12} color={INK} finish="satin" sides={12} />))}
        <Box at={[0, 0.11, 0.03]} size={[2.84, 0.13, 0.8]} color={PETROL} finish="cloth" round={0.04} />
        {[-0.86, 0, 0.86].map((x) => (
          <group key={x}>
            <Box at={[x, 0.22, 0.09]} size={[0.845, 0.2, 0.68]} color={PETROL} finish="cloth" round={0.07} />
            <Box at={[x, 0.36, -0.27]} size={[0.82, 0.4, 0.2]} color={PETROL} finish="cloth" round={0.085} rotation-x={-0.14} />
          </group>
        ))}
        {[-1.37, 1.37].map((x) => (
          <Box key={x} at={[x, 0.14, 0.03]} size={[0.13, 0.42, 0.8]} color={PETROL} finish="cloth" round={0.055} />
        ))}
        <Box at={[1.12, 0.43, -0.1]} size={[0.38, 0.36, 0.12]} color="#c98f52" finish="cloth" round={0.06} rotation={[-0.32, -0.3, 0.04]} />
        <Box at={[-1.16, 0.43, -0.11]} size={[0.36, 0.34, 0.12]} color="#d8d1c4" finish="cloth" round={0.06} rotation={[-0.3, 0.26, -0.05]} />
      </group>
      <ArcLamp />
      <group position={[F.coffeeTable.x, 0, F.coffeeTable.z]}>
        <Rod at={[0, 0.3, 0]} r={0.5} h={0.034} color={WALNUT} finish="wood" sides={64} scale={[1.26, 1, 0.72]} />
        {[[-0.36, 0], [0.32, 0.18], [0.32, -0.18]].map(([x, z]) => (
          <Rod key={`${x} ${z}`} at={[x!, 0, z!]} r={0.02} top={0.026} h={0.3} color={WALNUT} finish="wood" sides={16} />
        ))}
        <Box at={[0.26, 0.334, 0.03]} size={[0.3, 0.026, 0.22]} color="#e6dfd2" round={0.003} rotation-y={0.35} />
        <Box at={[0.27, 0.36, 0.03]} size={[0.25, 0.022, 0.19]} color="#8a4038" round={0.003} rotation-y={0.2} />
        <Turned at={[-0.26, 0.334, -0.02]} line={[[0.001, 0.008], [0.05, 0], [0.12, 0.035], [0.155, 0.075], [0.148, 0.078], [0.11, 0.045], [0.001, 0.022]]} color={INK} finish="satin" />
        {/* Consola portátil (estilo Switch) sobre la mesa de café: desaparece cuando un agente la toma en el sofá */}
        <group position={[0.0, 0.334, -0.14]} rotation-y={-0.18} ref={tableSwitch} userData={LIVE}>
          <Box at={[0, 0, 0]} size={[0.16, 0.016, 0.095]} color={INK} finish="gloss" round={0.005} />
          <Box at={[-0.098, 0, 0]} size={[0.036, 0.018, 0.095]} color="#3ba7c9" finish="satin" round={0.008} />
          <Box at={[0.098, 0, 0]} size={[0.036, 0.018, 0.095]} color="#d64f4f" finish="satin" round={0.008} />
        </group>
        <group position={[-0.04, 0.334, 0.13]} rotation-y={0.42}>
          <Box at={[0, 0, 0]} size={[0.13, 0.024, 0.075]} color="#262b34" finish="satin" round={0.014} />
          <Ball at={[-0.035, 0.024, 0]} r={0.011} color="#4ca3b5" finish="satin" />
          <Ball at={[0.035, 0.024, 0.006]} r={0.011} color="#e08a3c" finish="satin" />
        </group>
      </group>
      {/* The leather chair. */}
      <group position={[F.armchair.x, 0, F.armchair.z]} rotation-y={FACE.right}>
        {[-0.28, 0.28].flatMap((x) => [-0.24, 0.26].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.011} top={0.017} h={0.2} color={WALNUT} finish="wood" sides={12} />))}
        <Box at={[0, 0.19, 0.03]} size={[0.68, 0.17, 0.66]} color={COGNAC} finish="leather" round={0.07} />
        <Shell at={[0, 0.2, 0.04]} r={0.44} thick={0.11} h={0.46} reach={3.5} color={COGNAC} finish="leather" />
      </group>
      {LOUNGE.filter((s) => s.seat === "beanbag").map((s, i) => (
        <group key={s.x} position={[s.x - Math.sin(s.face) * 0.05, 0, s.z - Math.cos(s.face) * 0.05]} rotation-y={s.face}>
          <Turned line={[[0.001, 0], [0.34, 0.01], [0.44, 0.1], [0.42, 0.22], [0.28, 0.27], [0.001, 0.26]]} color={i ? "#a99c88" : "#7f8b7c"} finish="cloth" />
          <Shell at={[0, 0.1, 0.03]} r={0.47} thick={0.17} h={0.4} reach={2.3} color={i ? "#a99c88" : "#7f8b7c"} finish="cloth" />
        </group>
      ))}
      <group position={[F.counter.x, 0, F.counter.z]}>
        <Box at={[0, 0.05, 0]} size={[0.56, 0.8, 2.2]} color="#5b4433" finish="wood" round={0.004} />
        <mesh position={[0.2815, 0.45, 0]} rotation-y={FACE.right} material={counterFlutes()} receiveShadow>
          <planeGeometry args={[2.18, 0.78]} />
        </mesh>
        <Box at={[0.02, 0.85, 0]} size={[0.68, 0.04, 2.28]} color="#dedbd4" finish="gloss" round={0.006} />
        {/* The espresso machine. */}
        <group position={[-0.06, 0.89, -0.5]}>
          <Box at={[-0.02, 0.06, 0]} size={[0.32, 0.3, 0.46]} color={STEEL} finish="metal" round={0.03} />
          <Box at={[0.1, 0, 0]} size={[0.36, 0.045, 0.44]} color={INK} finish="satin" round={0.01} />
          <Rod at={[0.19, 0.17, -0.09]} r={0.03} h={0.05} color={INK} finish="satin" />
          <Rod at={[0.19, 0.17, 0.09]} r={0.03} h={0.05} color={INK} finish="satin" />
          {[-0.12, 0, 0.12].map((z) => (
            <Mug key={z} at={[-0.02, 0.36, z]} color={PAPER} />
          ))}
        </group>
        {[0.14, 0.26, 0.38].map((z, i) => (
          <Mug key={z} at={[0.05 + (i % 2) * 0.09, 0.89, z]} color={i === 1 ? PETROL : PAPER} />
        ))}
        {/* Chemex de café filtrado + molino y tarro de café colombiano */}
        <group position={[-0.06, 0.89, 0.56]}>
          <Turned line={[[0.001, 0], [0.068, 0], [0.074, 0.05], [0.034, 0.125], [0.064, 0.2], [0.058, 0.205], [0.028, 0.13]]} color="#dde6e8" finish="gloss" />
          <Rod at={[0, 0.1, 0]} r={0.037} h={0.048} color={OAK} finish="wood" sides={20} />
        </group>
        <group position={[0.08, 0.89, -0.88]}>
          <Box at={[0, 0, 0]} size={[0.13, 0.22, 0.13]} color="#262930" finish="satin" round={0.015} />
          <Rod at={[0, 0.22, 0]} r={0.052} top={0.065} h={0.08} color="#3a271c" finish="gloss" sides={20} />
        </group>
        <Rod at={[-0.12, 0.89, -0.86]} r={0.048} h={0.14} color="#8a5634" finish="matte" sides={18} />
        <Fern at={[-0.06, 0.89, 0.86]} size={1.1} seed={12} />
      </group>
    </>
  );
}

function ArcLamp() {
  const { x, z } = F.lamp;
  return (
    <group position={[x, 0, z]}>
      <Rod r={0.17} h={0.05} color="#dedbd4" finish="gloss" sides={48} />
      <Wire through={[[0, 0.03, 0], [0, 1.25, 0], [0.22, 1.95, 0.22], [0.85, 2.24, 0.85], [1.42, 2.04, 1.42]]} r={0.012} color={BRASS} finish="metal" />
      <group position={[1.46, 1.83, 1.46]}>
        <Turned line={[[0.21, 0], [0.205, 0.06], [0.16, 0.15], [0.08, 0.2], [0.001, 0.212]]} color={BRASS} finish="metal" />
        <Ball at={[0, 0.05, 0]} r={0.08} color={LAMP} glow={4} castShadow={false} />
      </group>
    </group>
  );
}

/** Two people with nothing to do play a game. */
function TableTennis({ world, powerOut = false }: { world: World; powerOut?: boolean }) {
  const ball = useRef<Mesh>(null!);
  const rallyClock = useRef(0);
  useFrame((_, rawDelta) => {
    if (!world.still && !powerOut) rallyClock.current += Math.min(rawDelta, 0.05);
    const b = world.still ? null : world.rally.ball(rallyClock.current);
    ball.current.visible = b !== null;
    if (b) ball.current.position.set(b.x - F.tennis.x, b.y, b.z - F.tennis.z);
  });
  const green = "#2f4c46";
  return (
    <group position={[F.tennis.x, 0, F.tennis.z]}>
      <Box at={[0, 0.72, 0]} size={[2.1, 0.03, 1.15]} color={green} finish="satin" round={0.004} />
      <Box at={[0, 0.7505, 0]} size={[2.1, 0.0015, 0.012]} color={PAPER} round={0} castShadow={false} />
      {[-0.565, 0.565].map((z) => (
        <Box key={z} at={[0, 0.7505, z]} size={[2.1, 0.0015, 0.016]} color={PAPER} round={0} castShadow={false} />
      ))}
      <Box at={[0, 0.75, 0]} size={[0.006, 0.13, 1.26]} color={PAPER} round={0.002} />
      {[-0.66, 0.66].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          {[-0.4, 0.4].map((z) => (
            <Box key={z} at={[0, 0, z]} size={[0.05, 0.72, 0.05]} color={OAK} finish="wood" round={0.008} />
          ))}
          <Box at={[0, 0.62, 0]} size={[0.04, 0.05, 0.8]} color={OAK} finish="wood" round={0.008} />
        </group>
      ))}
      <Ball ref={ball} r={0.022} color="#ffffff" userData={LIVE} />
    </group>
  );
}

function WhiteBoard({ text, font }: { text: string; font: string }) {
  const texture = useMemo(
    () =>
      drawn(1536, 768, (c) => {
        c.fillStyle = "#f6f6f4";
        c.fillRect(0, 0, 1536, 768);
        c.fillStyle = "#23272e";
        const size = text.length > 90 ? 84 : 104;
        c.font = `600 ${size}px ${font}`;
        c.letterSpacing = "-2px";
        c.textBaseline = "top";
        const lines: string[] = [];
        for (const word of (text || "Sin plan todavía").split(" ")) {
          const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
          if (!lines.length || c.measureText(longer).width > 1330) lines.push(word);
          else lines[lines.length - 1] = longer;
        }
        lines.slice(0, 6).forEach((l, i) => c.fillText(l, 92, 88 + i * size * 1.16));
      }),
    [text, font],
  );
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[-2.3, 0.82, ROOM.back]}>
      <Box at={[0, 0, 0.03]} size={[2.96, 1.48, 0.03]} color={STEEL} finish="metal" round={0.008} />
      <mesh position={[0, 0.74, 0.0465]} receiveShadow>
        <planeGeometry args={[2.92, 1.44]} />
        <meshPhysicalMaterial map={texture} roughness={0.25} clearcoat={0.5} clearcoatRoughness={0.1} />
      </mesh>
      <Box at={[0, -0.05, 0.07]} size={[0.9, 0.018, 0.08]} color={STEEL} finish="metal" round={0.005} />
      {[INK, "#b8465e", PETROL].map((c, i) => (
        <Rod key={c} at={[-0.24 + i * 0.17, -0.09, 0.08]} r={0.011} h={0.13} color={c} finish="satin" rotation-z={Math.PI / 2} sides={12} />
      ))}
    </group>
  );
}

function PinBoard() {
  const notes: ReadonlyArray<readonly [number, number, number, number, string, string]> = [
    [-0.52, 0.54, 0.28, 0.34, "#f2c166", "#e05a47"],
    [-0.18, 0.58, 0.25, 0.25, "#f5e6a8", "#e08a3c"],
    [0.16, 0.5, 0.3, 0.36, "#bce3ec", "#4ca3b5"],
    [0.52, 0.58, 0.23, 0.24, "#f0b9a8", "#e05a47"],
    [-0.48, 0.14, 0.3, 0.25, "#b7d9c2", "#5aa87c"],
    [-0.08, 0.12, 0.25, 0.29, PAPER, "#e08a3c"],
    [0.24, 0.15, 0.24, 0.24, "#f5e6a8", "#4ca3b5"],
    [0.53, 0.14, 0.25, 0.28, "#e6dfd2", "#5aa87c"],
  ];
  return (
    <group position={[ROOM.left, 0.98, -4.55]} rotation-y={FACE.right}>
      {/* Hitbox continuo para que todo el tablero de post-its y su marco respondan sin huecos ni glitches */}
      <mesh position={[0, 0.53, 0.07]} userData={COLLIDER}>
        <boxGeometry args={[1.78, 1.34, 0.28]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <Box at={[0, 0, 0.018]} size={[1.56, 1.08, 0.036]} color={OAK} finish="wood" round={0.006} />
      <Box at={[0, 0.03, 0.032]} size={[1.48, 1.02, 0.02]} color="#8f785d" finish="cloth" round={0.003} />
      {notes.map(([x, y, w, h, c, pin], i) => (
        <group key={i} position={[x, y, 0.046]} rotation-z={((i * 37) % 11) / 90 - 0.05}>
          <Box size={[w, h, 0.005]} color={c} round={0.002} />
          <Ball at={[0, h - 0.03, 0.007]} r={0.011} color={pin} finish="gloss" castShadow={false} />
        </group>
      ))}
    </group>
  );
}

function Safe() {
  return (
    <group position={[F.safe.x, 0, F.safe.z]}>
      <mesh position={[0, 0.47, 0.02]} userData={COLLIDER}>
        <boxGeometry args={[0.7, 0.98, 0.64]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <Box at={[0, 0.03, 0]} size={[0.54, 0.62, 0.5]} color="#33404a" finish="satin" round={0.02} />
      <Box at={[0, 0.07, 0.244]} size={[0.46, 0.54, 0.02]} color="#3c4b56" finish="satin" round={0.012} />
      <Rod at={[0.06, 0.32, 0.262]} r={0.062} h={0.024} color={BRASS} finish="metal" rotation-x={Math.PI / 2} />
      <Box at={[-0.13, 0.27, 0.262]} size={[0.018, 0.13, 0.022]} color={BRASS} finish="metal" round={0.006} />
      <Fern at={[0.04, 0.65, 0]} size={1.2} seed={6} />
    </group>
  );
}

/** For calls with several people. */
function Phone() {
  return (
    <group position={[-6.22, 0.747, -3.47]}>
      <mesh position={[0, 0.06, 0]} userData={COLLIDER}>
        <boxGeometry args={[0.28, 0.18, 0.28]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <Turned line={[[0.001, 0], [0.085, 0], [0.092, 0.014], [0.07, 0.034], [0.001, 0.04]]} color={INK} finish="satin" />
      <mesh position-y={0.036} rotation-x={-Math.PI / 2} material={paint(LAMP, "matte", 3)}>
        <ringGeometry args={[0.03, 0.036, 36]} />
      </mesh>
    </group>
  );
}

/** Estación de agua (fuentecita) y plato de comida para Ori, bajo el lado derecho de la ventana. */
function OriStation() {
  return (
    <group position={[-8.64, 0, -3.08]}>
      {/* Tapete oscuro de silicona */}
      <Box at={[0, 0, 0]} size={[0.36, 0.008, 0.62]} color="#262b33" finish="matte" round={0.012} castShadow={false} />
      {/* Fuente de agua automática para Ori */}
      <group position={[0, 0.008, -0.15]}>
        <Rod at={[0, 0, 0]} r={0.115} top={0.105} h={0.095} color="#ece7df" finish="gloss" sides={28} />
        <Rod at={[0, 0.094, 0]} r={0.096} h={0.008} color={STEEL} finish="metal" sides={28} />
        <Rod at={[0, 0.098, 0]} r={0.086} h={0.004} color="#6bc7de" glow={0.45} sides={24} castShadow={false} />
        {/* Pico metálico curvo + chorrito de agua */}
        <Wire through={[[-0.04, 0.098, 0], [-0.04, 0.165, 0], [0.005, 0.175, 0], [0.025, 0.152, 0]]} r={0.008} color={STEEL} finish="metal" />
        <Rod at={[0.026, 0.101, 0]} r={0.005} top={0.007} h={0.052} color="#9ee5f5" glow={0.7} sides={10} castShadow={false} />
        {/* LED azulito suave */}
        <Ball at={[0.108, 0.048, 0]} r={0.008} color="#4ca3b5" glow={1.8} castShadow={false} />
      </group>
      {/* Plato elevado con croquetas */}
      <group position={[0.01, 0.008, 0.16]}>
        <Box at={[0, 0, 0]} size={[0.19, 0.048, 0.19]} color={OAK} finish="wood" round={0.014} />
        <Rod at={[0, 0.042, 0]} r={0.082} top={0.088} h={0.024} color={STEEL} finish="metal" sides={24} />
        <Rod at={[0, 0.056, 0]} r={0.072} h={0.012} color="#5a3922" finish="matte" sides={20} />
        {[[-0.028, -0.014], [0.022, -0.02], [0.004, 0.018], [-0.022, 0.024], [0.032, 0.012], [0, -0.004]].map(([kx, kz], i) => (
          <Ball key={i} at={[kx!, 0.068 + (i % 2) * 0.004, kz!]} r={0.012} scale={[1.2, 0.75, 1]} color={i % 2 ? "#4a2c18" : "#6b462b"} finish="matte" />
        ))}
      </group>
    </group>
  );
}

/** Easter eggs de marca en las paredes: OIGA ESTO y ZORAKD. */
/** Decoración e identidad de marca exclusiva por piso: Piso 1 = Oiga esto (Reels/TikTok), Piso 2 = ZorakD (YouTube). */
function ChannelFloorDecor({ floorId, font, powerOut = false }: { floorId: string; font: string; powerOut?: boolean }) {
  const isOiga = floorId !== "zorak-d";
  const playTriGeo = useMemo(() => new CylinderGeometry(0.082, 0.082, 0.022, 3), []);
  const miniPlayGeo = useMemo(() => new CylinderGeometry(0.036, 0.036, 0.014, 3), []);

  const oigaSign = useMemo(
    () =>
      drawn(768, 288, (c) => {
        c.fillStyle = "#191513";
        c.fillRect(0, 0, 768, 288);
        c.strokeStyle = "#e08a3c";
        c.lineWidth = 8;
        c.strokeRect(18, 18, 732, 252);
        c.fillStyle = "#fff5e8";
        c.font = `750 92px ${font}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("OIGA ESTO", 384, 124);
        c.fillStyle = "#f0a04b";
        c.font = `650 30px ${font}`;
        c.fillText("@OIGAESTO · REELS & TIKTOK", 384, 212);
      }),
    [font],
  );

  const zorakSign = useMemo(
    () =>
      drawn(768, 288, (c) => {
        c.fillStyle = "#101722";
        c.fillRect(0, 0, 768, 288);
        c.strokeStyle = "#4ca3b5";
        c.lineWidth = 8;
        c.strokeRect(18, 18, 732, 252);
        c.fillStyle = "#4ca3b5";
        c.fillRect(46, 98, 14, 92);
        c.fillStyle = "#eef6fa";
        c.font = `750 96px ${font}`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText("ZORAKD", 392, 124);
        c.fillStyle = "#7fd2e3";
        c.font = `650 29px ${font}`;
        c.fillText("YOUTUBE · LONG-FORM & TECH", 392, 212);
      }),
    [font],
  );

  const reelPoster = useMemo(
    () =>
      drawn(256, 448, (c) => {
        const g = c.createLinearGradient(0, 0, 256, 448);
        g.addColorStop(0, "#2b1c17");
        g.addColorStop(0.55, "#4a2518");
        g.addColorStop(1, "#1a1518");
        c.fillStyle = g;
        c.fillRect(0, 0, 256, 448);
        c.fillStyle = "#e08a3c";
        c.fillRect(24, 34, 94, 28);
        c.fillStyle = "#191513";
        c.font = `700 16px ${font}`;
        c.textAlign = "center";
        c.fillText("9:16 REEL", 71, 53);
        c.fillStyle = "#fff3e4";
        c.font = `750 34px ${font}`;
        c.textAlign = "left";
        c.fillText("OIGA", 24, 286);
        c.fillText("ESTO", 24, 326);
        c.fillStyle = "rgba(255,255,255,0.22)";
        c.fillRect(24, 366, 160, 8);
        c.fillRect(24, 384, 110, 8);
        c.fillStyle = "#fe2c55";
        c.beginPath();
        c.arc(218, 310, 14, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#25f4ee";
        c.beginPath();
        c.arc(218, 352, 14, 0, Math.PI * 2);
        c.fill();
      }),
    [font],
  );

  const ytThumbPoster = useMemo(
    () =>
      drawn(448, 256, (c) => {
        const g = c.createLinearGradient(0, 0, 448, 256);
        g.addColorStop(0, "#101b29");
        g.addColorStop(0.6, "#193145");
        g.addColorStop(1, "#0d131c");
        c.fillStyle = g;
        c.fillRect(0, 0, 448, 256);
        c.strokeStyle = "rgba(76,163,181,0.45)";
        c.lineWidth = 4;
        c.strokeRect(16, 16, 416, 224);
        c.fillStyle = "#eef6fa";
        c.font = `750 42px ${font}`;
        c.textAlign = "left";
        c.fillText("DEEP DIVE", 34, 116);
        c.fillStyle = "#7fd2e3";
        c.font = `650 24px ${font}`;
        c.fillText("ZORAKD · 4K 16:9", 34, 156);
        // Barra de reproducción estilo YouTube + badge de duración larga
        c.fillStyle = "rgba(255,255,255,0.2)";
        c.fillRect(18, 228, 412, 7);
        c.fillStyle = "#e52d27";
        c.fillRect(18, 228, 276, 7);
        c.fillStyle = "#0b0e13";
        c.fillRect(342, 186, 78, 30);
        c.fillStyle = "#ffffff";
        c.font = `700 18px ${font}`;
        c.textAlign = "center";
        c.fillText("28:45", 381, 207);
      }),
    [font],
  );

  useEffect(() => {
    return () => {
      playTriGeo.dispose();
      miniPlayGeo.dispose();
      oigaSign.dispose();
      zorakSign.dispose();
      reelPoster.dispose();
      ytThumbPoster.dispose();
    };
  }, [playTriGeo, miniPlayGeo, oigaSign, zorakSign, reelPoster, ytThumbPoster]);

  return (
    <>
      {/* ==================== PISO 1: OIGA ESTO (REELS & TIKTOK) ==================== */}
      <group visible={isOiga} userData={LIVE}>
        {/* Pedazo de pared decorado detrás del Showrunner: panel acústico cálido con listones de nogal + luz ámbar */}
        <group position={[-6.05, 0, ROOM.back + 0.012]}>
          <Box at={[0, 0.04, 0.01]} size={[2.86, 2.58, 0.02]} color="#231c18" finish="matte" round={0.006} />
          <Box at={[0, 2.61, 0.024]} size={[2.86, 0.022, 0.018]} color="#e08a3c" glow={1.35} round={0.004} castShadow={false} />
          {/* Listones verticales de madera cálida a ambos lados del panel */}
          {[-1.34, -1.23, -1.12, -1.01, -0.9, 0.9, 1.01, 1.12, 1.23, 1.34].map((sx) => (
            <Box key={sx} at={[sx, 0.06, 0.028]} size={[0.052, 2.52, 0.024]} color="#8f5d38" finish="wood" round={0.004} />
          ))}

          {/* Letrero central OIGA ESTO */}
          <group position={[0, 1.66, 0.026]}>
            <Box at={[0, 0, 0.016]} size={[1.56, 0.58, 0.032]} color={WALNUT} finish="wood" round={0.01} />
            <mesh position={[0, 0.29, 0.034]} userData={LIVE}>
              <planeGeometry args={[1.48, 0.52]} />
              <meshStandardMaterial map={oigaSign} emissive="#e08a3c" emissiveMap={oigaSign} emissiveIntensity={powerOut ? 0 : 0.32} roughness={0.35} />
            </mesh>
          </group>

          {/* Logo 3D de Instagram (izquierda inferior del letrero) */}
          <group position={[-0.36, 1.04, 0.032]}>
            <Box at={[0, 0, 0.014]} size={[0.42, 0.42, 0.028]} color="#d63874" finish="satin" round={0.085} />
            <Box at={[0, 0.02, 0.016]} size={[0.38, 0.18, 0.027]} color="#e86f3a" finish="satin" round={0.06} />
            {/* Marco blanco interno de la cámara de IG + lente circular + punto del flash */}
            <Box at={[0, 0.065, 0.03]} size={[0.27, 0.022, 0.01]} color="#fff7f0" glow={0.45} round={0.008} />
            <Box at={[0, 0.335, 0.03]} size={[0.27, 0.022, 0.01]} color="#fff7f0" glow={0.45} round={0.008} />
            <Box at={[-0.125, 0.075, 0.03]} size={[0.022, 0.27, 0.01]} color="#fff7f0" glow={0.45} round={0.008} />
            <Box at={[0.125, 0.075, 0.03]} size={[0.022, 0.27, 0.01]} color="#fff7f0" glow={0.45} round={0.008} />
            <Rod at={[0, 0.21, 0.031]} r={0.074} h={0.012} color="#fff7f0" glow={0.45} rotation-x={Math.PI / 2} sides={20} />
            <Rod at={[0, 0.21, 0.035]} r={0.048} h={0.012} color="#d63874" finish="satin" rotation-x={Math.PI / 2} sides={18} />
            <Ball at={[0.085, 0.295, 0.036]} r={0.017} color="#fff7f0" glow={0.6} castShadow={false} />
          </group>

          {/* Logo 3D de TikTok (derecha inferior del letrero: nota musical con desfase cian + coral + blanco) */}
          <group position={[0.36, 1.04, 0.032]}>
            <Box at={[0, 0, 0.014]} size={[0.42, 0.42, 0.028]} color="#12141a" finish="satin" round={0.085} />
            {/* Sombra cian desplazada */}
            <Box at={[0.006, 0.12, 0.028]} size={[0.034, 0.21, 0.008]} color="#25f4ee" glow={0.8} round={0.008} castShadow={false} />
            <Rod at={[-0.048, 0.145, 0.028]} r={0.055} h={0.008} color="#25f4ee" glow={0.8} rotation-x={Math.PI / 2} sides={16} castShadow={false} />
            {/* Sombra coral desplazada */}
            <Box at={[0.03, 0.108, 0.029]} size={[0.034, 0.21, 0.008]} color="#fe2c55" glow={0.8} round={0.008} castShadow={false} />
            <Box at={[0.072, 0.275, 0.029]} size={[0.095, 0.034, 0.008]} color="#fe2c55" glow={0.8} round={0.01} rotation-z={-0.25} castShadow={false} />
            {/* Nota blanca principal al frente */}
            <Box at={[0.018, 0.115, 0.034]} size={[0.034, 0.215, 0.01]} color="#ffffff" glow={0.55} round={0.008} />
            <Box at={[0.062, 0.282, 0.034]} size={[0.095, 0.034, 0.01]} color="#ffffff" glow={0.55} round={0.01} rotation-z={-0.25} />
            <Rod at={[-0.038, 0.138, 0.034]} r={0.055} h={0.01} color="#ffffff" glow={0.55} rotation-x={Math.PI / 2} sides={18} />
            <Rod at={[-0.038, 0.138, 0.038]} r={0.026} h={0.01} color="#12141a" finish="satin" rotation-x={Math.PI / 2} sides={14} />
          </group>
        </group>

        {/* Pared izquierda sobre la barra de café: 3 marcos verticales 9:16 (formato Reels/TikTok) */}
        <group position={[ROOM.left + 0.015, 1.48, -0.1]} rotation-y={FACE.right}>
          {([-0.58, 0, 0.58] as const).map((fz) => (
            <group key={fz} position={[fz, 0, 0]}>
              <Box at={[0, 0, 0.014]} size={[0.42, 0.72, 0.026]} color={WALNUT} finish="wood" round={0.012} />
              <mesh position={[0, 0.36, 0.029]} userData={LIVE}>
                <planeGeometry args={[0.36, 0.65]} />
                <meshStandardMaterial map={reelPoster} emissive="#e08a3c" emissiveMap={reelPoster} emissiveIntensity={powerOut ? 0 : 0.18} roughness={0.4} />
              </mesh>
            </group>
          ))}
        </group>
      </group>

      {/* ==================== PISO 2: ZORAKD (YOUTUBE LONG-FORM) ==================== */}
      <group visible={!isOiga} userData={LIVE}>
        {/* Pedazo de pared decorado detrás del Showrunner: set tech azul noche + paneles acústicos + LED cian */}
        <group position={[-6.05, 0, ROOM.back + 0.012]}>
          <Box at={[0, 0.04, 0.01]} size={[2.86, 2.58, 0.02]} color="#131a24" finish="satin" round={0.006} />
          <Box at={[0, 2.61, 0.024]} size={[2.86, 0.022, 0.018]} color="#4ca3b5" glow={1.45} round={0.004} castShadow={false} />
          {/* Bloques acústicos geométricos oscuros estilo estudio tech de YouTube */}
          {([-1.14, 1.14] as const).flatMap((sx) =>
            ([0.42, 0.96, 1.5, 2.04] as const).map((sy, idx) => (
              <Box
                key={`${sx} ${sy}`}
                at={[sx, sy, 0.028]}
                size={[0.42, 0.44, idx % 2 === 0 ? 0.028 : 0.018]}
                color={idx % 2 === 0 ? "#1d2735" : "#18212d"}
                finish="matte"
                round={0.01}
              />
            )),
          )}

          {/* Letrero central ZORAKD */}
          <group position={[0, 1.66, 0.026]}>
            <Box at={[0, 0, 0.016]} size={[1.6, 0.58, 0.032]} color="#1b2430" finish="metal" round={0.01} />
            <mesh position={[0, 0.29, 0.034]} userData={LIVE}>
              <planeGeometry args={[1.52, 0.52]} />
              <meshStandardMaterial map={zorakSign} emissive="#4ca3b5" emissiveMap={zorakSign} emissiveIntensity={powerOut ? 0 : 0.36} roughness={0.32} />
            </mesh>
          </group>

          {/* Botón Rojo 3D de YouTube (Play Button icónico debajo del letrero ZORAKD) */}
          <group position={[-0.28, 1.03, 0.032]}>
            <Box at={[0, 0, 0.016]} size={[0.62, 0.43, 0.032]} color="#df2926" finish="satin" round={0.088} />
            <mesh position={[0.014, 0.215, 0.036]} rotation={[Math.PI / 2, 0, Math.PI / 2]} geometry={playTriGeo} material={paint("#ffffff", "matte", 0.55)} />
          </group>

          {/* Placa metálica plateada estilo YouTube Creator Award para ZorakD */}
          <group position={[0.42, 1.01, 0.032]}>
            <Box at={[0, 0, 0.014]} size={[0.36, 0.47, 0.026]} color="#c9cfd6" finish="metal" round={0.016} />
            <Box at={[0, 0.19, 0.028]} size={[0.2, 0.14, 0.01]} color="#252a32" finish="metal" round={0.03} />
            <mesh position={[0.006, 0.26, 0.036]} rotation={[Math.PI / 2, 0, Math.PI / 2]} geometry={miniPlayGeo} material={paint("#eef2f6", "metal")} />
            <Box at={[0, 0.08, 0.028]} size={[0.22, 0.018, 0.006]} color="#535b66" finish="metal" round={0.004} />
            <Box at={[0, 0.045, 0.028]} size={[0.15, 0.012, 0.006]} color="#6f7885" finish="metal" round={0.004} />
          </group>
        </group>

        {/* Pared izquierda sobre la barra de café: 2 marcos horizontales 16:9 (Thumbnails / Widescreen YouTube) */}
        <group position={[ROOM.left + 0.015, 1.54, -0.1]} rotation-y={FACE.right}>
          {([-0.46, 0.46] as const).map((fz) => (
            <group key={fz} position={[fz, 0, 0]}>
              <Box at={[0, 0, 0.014]} size={[0.8, 0.49, 0.026]} color="#1b222c" finish="metal" round={0.012} />
              <mesh position={[0, 0.245, 0.029]} userData={LIVE}>
                <planeGeometry args={[0.74, 0.43]} />
                <meshStandardMaterial map={ytThumbPoster} emissive="#4ca3b5" emissiveMap={ytThumbPoster} emissiveIntensity={powerOut ? 0 : 0.2} roughness={0.35} />
              </mesh>
            </group>
          ))}
        </group>
      </group>
    </>
  );
}

/** Rincón gamer retro: televisor CRT clásico encendido + consola vintage con controles y cartuchos. */
function RetroCorner({ world, font, powerOut = false }: { world: World; font: string; powerOut?: boolean }) {
  const pad1 = useRef<Group>(null!);
  const pad2 = useRef<Group>(null!);
  const wasPlaying = useRef(false);
  const lastFrame = useRef(-1);

  const drawIdleScreen = useMemo(
    () => (c: CanvasRenderingContext2D) => {
      // Cielo retro pixelado (pantalla por defecto "PRESS START")
      c.fillStyle = "#16213e";
      c.fillRect(0, 0, 512, 384);
      c.fillStyle = "#1e3a5f";
      c.fillRect(0, 140, 512, 120);
      // Estrellas pixel
      c.fillStyle = "#f2ede4";
      for (const [x, y] of [[52, 42], [116, 74], [210, 38], [340, 62], [442, 46], [400, 108]] as const) c.fillRect(x, y, 8, 8);
      // Suelo y bloques pixel
      c.fillStyle = "#2d6a4f";
      c.fillRect(0, 290, 512, 24);
      c.fillStyle = "#7b4f2c";
      c.fillRect(0, 314, 512, 70);
      // Bloques dorados + moneditas
      c.fillStyle = "#e08a3c";
      c.fillRect(140, 198, 42, 42);
      c.fillRect(188, 198, 42, 42);
      c.fillRect(236, 198, 42, 42);
      c.fillStyle = "#ffd166";
      c.fillRect(198, 152, 20, 28);
      // Personajes pixelados
      c.fillStyle = "#e05a47";
      c.fillRect(92, 250, 28, 40);
      c.fillStyle = "#4ca3b5";
      c.fillRect(354, 242, 34, 48);
      // Texto arcade
      c.fillStyle = "#ffd166";
      c.font = `700 32px ${font}`;
      c.textAlign = "center";
      c.fillText("PRESS START", 256, 118);
      // Scanlines CRT horizontales
      c.fillStyle = "rgba(0,0,0,0.22)";
      for (let y = 0; y < 384; y += 6) c.fillRect(0, y, 512, 2);
    },
    [font],
  );

  const crtScreen = useMemo(() => {
    const tex = drawn(512, 384, drawIdleScreen);
    tex.generateMipmaps = false;
    tex.minFilter = LinearFilter;
    return tex;
  }, [drawIdleScreen]);

  useEffect(() => () => crtScreen.dispose(), [crtScreen]);

  useFrame(({ clock }) => {
    if (powerOut) return;
    let players = 0;
    for (const a of world.actors.values()) if (beanbagPropOf(a) === "snes") players++;
    pad1.current.visible = players < 1;
    pad2.current.visible = players < 2;

    const active = players > 0 && !world.still;
    if (!active) {
      if (wasPlaying.current) {
        wasPlaying.current = false;
        const ctx = (crtScreen.image as HTMLCanvasElement).getContext("2d")!;
        drawIdleScreen(ctx);
        crtScreen.needsUpdate = true;
      }
      return;
    }

    const t = clock.elapsedTime;
    if (wasPlaying.current && t - lastFrame.current < 1 / 16) return;
    wasPlaying.current = true;
    lastFrame.current = t;

    const c = (crtScreen.image as HTMLCanvasElement).getContext("2d")!;
    const scroll = t * 145;

    // Cielo y horizonte en movimiento (parallax)
    c.fillStyle = "#16213e";
    c.fillRect(0, 0, 512, 384);
    c.fillStyle = "#1e3a5f";
    c.fillRect(0, 146, 512, 144);

    // Estrellas y nubecitas retro con parallax suave
    c.fillStyle = "#f2ede4";
    for (const [sx, sy] of [[60, 44], [150, 76], [250, 38], [370, 64], [470, 48], [430, 108]] as const) {
      const px = (512 + ((sx - scroll * 0.18) % 512)) % 512;
      c.fillRect(px, sy, 8, 8);
    }
    c.fillStyle = "rgba(235, 244, 255, 0.2)";
    for (let i = 0; i < 3; i++) {
      const cx = (620 - ((scroll * 0.32 + i * 210) % 620)) - 80;
      c.fillRect(cx, 84 + (i % 2) * 26, 68, 18);
      c.fillRect(cx + 14, 72 + (i % 2) * 26, 40, 14);
    }

    // Colinas pixel de fondo
    c.fillStyle = "#22495c";
    for (let i = 0; i < 4; i++) {
      const hx = (640 - ((scroll * 0.48 + i * 160) % 640)) - 110;
      c.fillRect(hx, 232, 96, 58);
      c.fillRect(hx + 18, 210, 60, 24);
    }

    // Bloques flotantes dorados + tubería retro que avanzan por el nivel
    const cycle = 560;
    const blockBaseX = (cycle - ((scroll + 120) % cycle)) - 48;
    const pipeX = (cycle - ((scroll + 390) % cycle)) - 48;

    // Salto automático del Jugador 1 cuando pasa bajo los bloques o sobre la tubería
    const p1X = 112;
    const nearBlock1 = Math.abs(blockBaseX + 48 - p1X) < 62;
    const nearPipe1 = Math.abs(pipeX + 22 - p1X) < 66;
    const jump1 = nearBlock1
      ? Math.cos(((blockBaseX + 48 - p1X) / 62) * (Math.PI / 2)) * 68
      : nearPipe1
        ? Math.cos(((pipeX + 22 - p1X) / 66) * (Math.PI / 2)) * 78
        : 0;
    const hitBlock = nearBlock1 && jump1 > 48;

    // Dibujar trío de bloques flotantes (el del centro rebota y suelta moneda al golpearlo)
    for (let b = 0; b < 3; b++) {
      const bx = blockBaseX + b * 46;
      const bounce = b === 1 && hitBlock ? -12 : 0;
      c.fillStyle = b === 1 ? "#f0a04b" : "#e08a3c";
      c.fillRect(bx, 184 + bounce, 40, 40);
      c.fillStyle = "#8c4f1e";
      c.fillRect(bx + 4, 218 + bounce, 32, 4);
    }
    if (hitBlock) {
      c.fillStyle = "#ffd166";
      c.fillRect(blockBaseX + 56, 128 - (jump1 - 48) * 1.1, 18, 26);
    }

    // Tubería verde clásica
    c.fillStyle = "#3b8c5e";
    c.fillRect(pipeX + 4, 236, 40, 54);
    c.fillStyle = "#4ead76";
    c.fillRect(pipeX, 222, 48, 16);

    // Suelo con bloques que corren hacia la izquierda
    c.fillStyle = "#2d6a4f";
    c.fillRect(0, 290, 512, 22);
    c.fillStyle = "#7b4f2c";
    c.fillRect(0, 312, 512, 72);
    c.fillStyle = "#59371d";
    const tileShift = Math.floor(scroll) % 48;
    for (let gx = -tileShift; gx < 520; gx += 48) {
      c.fillRect(gx, 312, 4, 72);
      c.fillRect(gx, 344, 48, 4);
    }

    // Función para dibujar héroe pixelado corriendo/saltando
    const drawHero = (hx: number, jumpY: number, mainCol: string, visorCol: string, phase: number) => {
      const hy = Math.round(248 - Math.max(0, jumpY));
      const stride = jumpY > 6 ? 6 : Math.sin(t * 18 + phase) > 0 ? 5 : -5;
      c.fillStyle = mainCol;
      c.fillRect(hx, hy, 28, 30);
      c.fillRect(hx - 4, hy, 34, 8); // gorrita retro
      c.fillStyle = visorCol;
      c.fillRect(hx + 16, hy + 10, 10, 8); // ojos/visor mirando adelante
      // Piernas animadas corriendo
      c.fillStyle = "#23293a";
      c.fillRect(hx + 2 + stride, hy + 30, 10, 12);
      c.fillRect(hx + 16 - stride, hy + 30, 10, 12);
    };

    // Jugador 1 (siempre que haya al menos 1 agente jugando)
    drawHero(p1X, jump1, "#e05a47", "#ffe8d6", 0);

    // Jugador 2 co-op (aparece automáticamente cuando hay 2 agentes sentados en los pufs)
    if (players >= 2) {
      const p2X = 64;
      const nearBlock2 = Math.abs(blockBaseX + 48 - p2X) < 62;
      const nearPipe2 = Math.abs(pipeX + 22 - p2X) < 66;
      const jump2 = nearBlock2
        ? Math.cos(((blockBaseX + 48 - p2X) / 62) * (Math.PI / 2)) * 64
        : nearPipe2
          ? Math.cos(((pipeX + 22 - p2X) / 66) * (Math.PI / 2)) * 78
          : 0;
      drawHero(p2X, jump2, "#4ca3b5", "#e8fbff", 1.9);
    }

    // HUD Arcade superior (1P y 2P en vivo)
    const score1 = String(1200 + (Math.floor(t * 25) % 8800)).padStart(5, "0");
    c.fillStyle = "#ffd166";
    c.font = `700 22px ${font}`;
    c.textAlign = "left";
    c.fillText(`1P ${score1}`, 24, 34);
    if (players >= 2) {
      const score2 = String(950 + (Math.floor(t * 22) % 8800)).padStart(5, "0");
      c.fillStyle = "#7fd2e3";
      c.textAlign = "right";
      c.fillText(`2P ${score2}`, 488, 34);
    }

    // Scanlines CRT horizontales
    c.fillStyle = "rgba(0,0,0,0.22)";
    for (let y = 0; y < 384; y += 6) c.fillRect(0, y, 512, 2);

    crtScreen.needsUpdate = true;
  });

  return (
    <group position={[F.retroCorner.x, 0, F.retroCorner.z]} rotation-y={FACE.left}>
      {/* Hitbox clicable de todo el mueble retro + televisor CRT + consola SNES */}
      <mesh position={[0, 0.6, 0.05]} userData={COLLIDER}>
        <boxGeometry args={[1.44, 1.24, 0.78]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {/* Alfombra gamer sutil frente al televisor CRT y los pufs */}
      <Box at={[0, 0, 1.05]} size={[2.55, 0.007, 2.35]} color="#353d49" finish="cloth" round={0.02} castShadow={false} />
      {/* Mueblecito retro de nogal */}
      {[[-0.54, -0.22], [0.54, -0.22], [-0.54, 0.22], [0.54, 0.22]].map(([x, z]) => (
        <Rod key={`${x} ${z}`} at={[x!, 0, z!]} r={0.02} h={0.14} color={WALNUT} finish="wood" sides={12} />
      ))}
      <Box at={[0, 0.14, 0]} size={[1.24, 0.035, 0.56]} color={WALNUT} finish="wood" round={0.006} />
      <Box at={[0, 0.48, 0]} size={[1.24, 0.04, 0.56]} color={WALNUT} finish="wood" round={0.008} />
      <Box at={[-0.6, 0.17, 0]} size={[0.036, 0.31, 0.54]} color={WALNUT} finish="wood" round={0.004} />
      <Box at={[0.6, 0.17, 0]} size={[0.036, 0.31, 0.54]} color={WALNUT} finish="wood" round={0.004} />
      <Box at={[0, 0.17, -0.25]} size={[1.18, 0.31, 0.02]} color="#4e3929" finish="wood" round={0.002} />

      {/* Televisor CRT retro (estilo Sony Trinitron) */}
      <group position={[-0.18, 0.52, -0.02]}>
        {/* Carcasa delantera */}
        <Box at={[0, 0, 0.06]} size={[0.64, 0.54, 0.28]} color="#2d3138" finish="satin" round={0.028} />
        {/* Tubo trasero clásico (joroba del CRT) */}
        <Box at={[0, 0.07, -0.15]} size={[0.46, 0.38, 0.22]} color="#23262c" finish="satin" round={0.024} />
        {/* Marco oscuro de pantalla */}
        <Box at={[-0.03, 0.07, 0.195]} size={[0.48, 0.38, 0.02]} color="#14161a" finish="matte" round={0.012} />
        {/* Pantalla CRT iluminada con scanlines */}
        <mesh visible={!powerOut} position={[-0.03, 0.26, 0.207]} userData={LIVE}>
          <planeGeometry args={[0.44, 0.33]} />
          <meshStandardMaterial map={crtScreen} emissive="#ffffff" emissiveMap={crtScreen} emissiveIntensity={0.78} roughness={0.18} />
        </mesh>
        {/* Rejilla de parlante, botones y LED verde encendido */}
        <Box at={[0.245, 0.2, 0.202]} size={[0.065, 0.2, 0.008]} color="#1c1f24" round={0.003} />
        <Ball at={[0.245, 0.11, 0.206]} r={0.012} color="#5aa87c" glow={2.4} castShadow={false} />
        <Box at={[0.245, 0.06, 0.202]} size={[0.05, 0.022, 0.012]} color="#4a4f5a" round={0.003} />
        {/* Antena clásica tipo conejo sutil */}
        <Rod at={[-0.08, 0.54, -0.04]} r={0.006} h={0.26} color={STEEL} finish="metal" rotation-z={0.34} sides={8} />
        <Rod at={[0.08, 0.54, -0.04]} r={0.006} h={0.26} color={STEEL} finish="metal" rotation-z={-0.34} sides={8} />
      </group>

      {/* Consola retro clásica (estilo SNES) bien visible al lado del CRT */}
      <group position={[0.38, 0.52, 0.04]}>
        <Box at={[0, 0, 0]} size={[0.34, 0.085, 0.26]} color="#cfc9be" finish="satin" round={0.012} />
        <Box at={[0, 0.085, -0.03]} size={[0.19, 0.02, 0.055]} color="#8b857b" round={0.004} />
        {/* Cartucho insertado */}
        <Box at={[0, 0.095, -0.03]} size={[0.16, 0.095, 0.028]} color="#b8465e" finish="satin" round={0.004} />
        {/* Botones Power / Reset morados + LED rojo */}
        <Box at={[-0.09, 0.085, 0.06]} size={[0.045, 0.016, 0.045]} color="#7e63b8" round={0.004} />
        <Box at={[0.09, 0.085, 0.06]} size={[0.045, 0.016, 0.045]} color="#9d85d1" round={0.004} />
        <Ball at={[-0.12, 0.06, 0.132]} r={0.009} color="#e04f4f" glow={2.5} castShadow={false} />
      </group>

      {/* Controles clásicos en el estante inferior: se ocultan cuando 1 o 2 agentes los toman para jugar en el CRT */}
      <group position={[-0.24, 0.175, 0.08]} ref={pad1} userData={LIVE}>
        <Box at={[0, 0, 0]} size={[0.18, 0.028, 0.085]} color="#cfc9be" finish="satin" round={0.016} />
        <Box at={[-0.05, 0.028, 0]} size={[0.036, 0.008, 0.012]} color={INK} round={0.002} />
        <Box at={[-0.05, 0.028, 0]} size={[0.012, 0.008, 0.036]} color={INK} round={0.002} />
        <Ball at={[0.045, 0.03, -0.012]} r={0.009} color="#7e63b8" />
        <Ball at={[0.062, 0.03, 0.008]} r={0.009} color="#4ca3b5" />
      </group>
      <group position={[0.02, 0.175, 0.1]} rotation-y={-0.25} ref={pad2} userData={LIVE}>
        <Box at={[0, 0, 0]} size={[0.18, 0.028, 0.085]} color="#cfc9be" finish="satin" round={0.016} />
        <Ball at={[0.05, 0.03, 0]} r={0.01} color="#e08a3c" />
      </group>
      {/* Fila de cartuchos de colores en el estante inferior */}
      {["#4ca3b5", "#e08a3c", "#5aa87c", "#9068bb", "#b8465e"].map((col, i) => (
        <Box key={col} at={[0.28 + i * 0.045, 0.175, 0.02]} size={[0.032, 0.16, 0.14]} color={col} finish="satin" round={0.004} />
      ))}
    </group>
  );
}

const Fixed = memo(function Fixed({ world, font, powerOut = false }: { world: World; font: string; powerOut?: boolean }) {
  return (
    <>
      <Floor />
      <Walls />
      <Rug x={-5.9} z={-3.45} w={3.4} d={2.7} role="manager" />
      <Rug x={2.25} z={-3.22} w={3.1} d={2.35} role="researcher" />
      <Rug x={5.7} z={-1.55} w={2.6} d={3.0} role="designer" />
      <Rug x={2.45} z={2.15} w={3.0} d={2.3} role="tester" />
      <Lounge world={world} />
      <BoardGame world={world} powerOut={powerOut} />
      <OriStation />
      <TableTennis world={world} powerOut={powerOut} />
      <Fig at={[F.plantBack.x, 0, F.plantBack.z]} tall={1.95} />
      <Olive at={[F.plantRight.x, 0, F.plantRight.z]} />
      <Fig at={[F.plantFront.x, 0, F.plantFront.z]} tall={1.35} seed={7} />
      {/* Plantas extra para ambiente cálido */}
      <Fig at={[-8.35, 0, 1.65]} tall={1.55} seed={19} />
      <Fig at={[0.25, 0, -5.48]} tall={1.48} seed={24} />
      <Fern at={[-7.55, 0, -5.25]} size={1.35} seed={31} />
      <Fern at={[7.55, 0, 1.15]} size={1.42} seed={42} />
    </>
  );
});

export interface RoomProps {
  world: World;
  busy: ReadonlySet<string>;
  /** By desk. */
  computers: ReadonlyMap<string, Computer>;
  boardLook: BoardId;
  boardSelectedId?: string | null;
  news: News;
  floorId: string;
  floorTitle: string;
  timeZone: string;
  night: number;
  font: string;
  powerOut?: boolean;
  onThing(thing: Thing): void;
  onComputer(name: string): void;
  onHover(thing: Thing | null): void;
  onDesk(desk: string | null): void;
}

export const Room = memo(function Room({ world, busy, computers, boardLook, boardSelectedId, news, floorId, floorTitle, timeZone, night, font, powerOut = false, onThing, onComputer, onHover, onDesk }: RoomProps) {
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentHover = useRef<Thing | null>(null);
  const thingHits = useRef(new Map<Thing, Set<Object3D>>());
  const deskTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentDesk = useRef<string | null>(null);
  const deskHits = useRef(new Map<string, Set<Object3D>>());

  useEffect(
    () => () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
      if (deskTimer.current) clearTimeout(deskTimer.current);
    },
    [],
  );

  const setStableHover = (next: Thing | null, obj?: Object3D) => {
    if (next !== null) {
      if (obj) {
        let set = thingHits.current.get(next);
        if (!set) {
          set = new Set();
          thingHits.current.set(next, set);
        }
        set.add(obj);
      }
      if (hoverTimer.current) {
        clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
      }
      currentHover.current = next;
      onHover(next);
      return;
    }
    if (obj && currentHover.current) {
      const set = thingHits.current.get(currentHover.current);
      if (set) {
        set.delete(obj);
        if (set.size > 0) return;
      }
    }
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      currentHover.current = null;
      onHover(null);
    }, 45);
  };

  const setStableDesk = (deskId: string, at: boolean, obj?: Object3D) => {
    if (at) {
      if (obj) {
        let set = deskHits.current.get(deskId);
        if (!set) {
          set = new Set();
          deskHits.current.set(deskId, set);
        }
        set.add(obj);
      }
      if (deskTimer.current) {
        clearTimeout(deskTimer.current);
        deskTimer.current = null;
      }
      currentDesk.current = deskId;
      onDesk(deskId);
      return;
    }
    if (obj) {
      const set = deskHits.current.get(deskId);
      if (set) {
        set.delete(obj);
        if (set.size > 0) return;
      }
    }
    if (currentDesk.current !== deskId) return;
    if (deskTimer.current) clearTimeout(deskTimer.current);
    deskTimer.current = setTimeout(() => {
      if (currentDesk.current === deskId) {
        currentDesk.current = null;
        onDesk(null);
      }
    }, 45);
  };

  const thing = (name: Thing, children: ReactNode) => (
    <group
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 4) return; // the view was turned
        e.stopPropagation();
        onThing(name);
      }}
      onPointerOver={(e) => (e.stopPropagation(), setStableHover(name, e.object))}
      onPointerMove={(e) => (e.stopPropagation(), setStableHover(name, e.object))}
      onPointerOut={(e) => setStableHover(null, e.object)}
    >
      {children}
    </group>
  );
  const all = useRef<Group>(null!);
  useLayoutEffect(() => {
    const undo = fuse(all.current);
    all.current.traverse((o) => {
      if (o instanceof Mesh && !o.userData.collider) o.raycast = NO_RAYCAST;
    });
    return undo;
  }, []);
  return (
    <group ref={all}>
      <Fixed world={world} font={font} powerOut={powerOut} />
      <ChannelFloorDecor floorId={floorId} font={font} powerOut={powerOut} />
      {DESKS.map((d) => {
        const mine = computers.get(d.id);
        return (
          <OnDesk
            key={d.id}
            value={
              mine
                ? {
                    picture: mine.picture,
                    powerOut,
                    click: () => onComputer(mine.name),
                    point: (at, obj) => setStableDesk(d.id, at, obj),
                  }
                : { picture: null, powerOut }
            }
          >
            <Workplace desk={d} world={world} on={busy.has(d.id)} powerOut={powerOut} />
          </OnDesk>
        );
      })}
      {thing("door", <Door world={world} powerOut={powerOut} />)}
      {thing("board", <Board look={boardLook} selectedId={boardSelectedId} news={news} floor={floorTitle} timeZone={timeZone} font={font} night={night} still={world.still} powerOut={powerOut} />)}
      {thing("shelf", <Shelf />)}
      {thing("ideas", <PinBoard />)}
      {thing("safe", <Safe />)}
      {thing("phone", <Phone />)}
      {thing("retro", <RetroCorner world={world} font={font} powerOut={powerOut} />)}
      {thing("teepee", <OriTeepee />)}
      {thing("scratcher", <OriScratcher />)}
      {thing("perch", <OriWallPerch />)}
      <StudioFloorLamps powerOut={powerOut} />
    </group>
  );
});

/** Where the name of a thing is shown. */
export const THING_AT: Record<Thing, Vec> = {
  door: [ROOM.left, 2.35, DOOR.z],
  board: [WALL, 2.42, ROOM.back],
  shelf: [F.shelf.x, 2.45, F.shelf.z],
  ideas: [ROOM.left, 2.15, -4.55],
  safe: [F.safe.x, 1.25, F.safe.z],
  phone: [-6.22, 1.1, -3.47],
  retro: [F.retroCorner.x - 0.1, 1.38, F.retroCorner.z],
  ori: [TEEPEE.x, 0.52, TEEPEE.z],
  teepee: [TEEPEE.x, 0.9, TEEPEE.z],
  scratcher: [SCRATCHER.x, 1.02, SCRATCHER.z],
  perch: [WALL_PERCH.x + 0.18, 1.56, WALL_PERCH.z - 0.08],
};

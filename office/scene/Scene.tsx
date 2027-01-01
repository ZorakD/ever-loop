"use client";

import { Canvas, events, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Group, Mesh, PCFSoftShadowMap, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { FloorInfo } from "../server/types.ts";
import { pictureAt } from "../ui/api.ts";
import { RoleIcon, StepIcon } from "../ui/bits.tsx";
import { personNameEs, stepTextEs } from "../ui/es.ts";
import type { BoardId, DesignId, StyleId } from "../world/designs.ts";
import { isDark, type Light } from "../world/light.ts";
import { ROLE_COLORS } from "../world/look.ts";
import { DESKS, FURNITURE as F, LEVEL, ROOM, SCRATCHER, TEEPEE, WALL, WALL_PERCH } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import type { World } from "../world/world.ts";
import { beside, Building, groundOf, heightOf } from "./Building.tsx";
import { LAND, X, Z } from "./building/shapes.tsx";
import { Lighting } from "./Light.tsx";
import { OriCat } from "./Ori.tsx";
import { PEOPLE } from "./people/index.ts";
import { Person, topOf } from "./Person.tsx";
import { isCompactGpuDevice } from "./picture.ts";
import { Room, THING_AT, type Thing } from "./Room.tsx";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface SceneProps {
  stage: Stage;
  insets: Insets;
  light: Light;
  daylight: Light;
  design: DesignId;
  style: StyleId;
  boardLook: BoardId;
  showStreetInside: boolean;
  floorId: string;
  floorTitle: string;
  timeZone: string;
  chosen: string | null;
  openScreen?: string | null;
  facing: boolean;
  atBoard?: boolean;
  atIdeas?: boolean;
  boardDossierOpen?: boolean;
  boardSelectedId?: string | null;
  atRetro?: boolean;
  still: boolean;
  powerOut?: boolean;
  things: Record<Thing, string>;
  home: number;
  onMoved(moved: boolean): void;
  onChoose(name: string): void;
  onFloor(floorId: string): void;
  onThing(thing: Thing): void;
  onInspectBoard?(): void;
  onComputer(name: string): void;
  onMessage(id: string): void;
  onEmptyClick?(): void;
  onChange(): void;
  onReady(): void;
}

const FURTHEST = 420;
const FAR = FURTHEST + 70;
const FONT = '"Mona Sans Variable", sans-serif';

function shortBubbleText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export const Scene = memo(function Scene(props: SceneProps) {
  const { stage, chosen, things, onChoose, onMessage } = props;
  const compactGpu = useMemo(() => isCompactGpuDevice(), []);
  const [, redraw] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const personTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setStablePerson = (next: string | null) => {
    if (personTimer.current) {
      clearTimeout(personTimer.current);
      personTimer.current = null;
    }
    if (next !== null) {
      setHovered(next);
      return;
    }
    personTimer.current = setTimeout(() => setHovered(null), 45);
  };
  useEffect(() => () => { if (personTimer.current) clearTimeout(personTimer.current); }, []);
  const [thing, setThing] = useState<Thing | null>(null);
  const [desk, setDesk] = useState<string | null>(null);
  const [storey, setStorey] = useState<string | null>(null);
  const [font, setFont] = useState("sans-serif");
  const labels = useRef(new Map<string, HTMLElement>());
  const dragging = useRef(false);
  const movedPx = useRef(0);
  const handledClick = useRef(false);
  const { world, storeys } = stage;
  const inside = stage.lid === 1;
  const outside = stage.outside && stage.lid === 0;
  const fullExterior = stage.outside || stage.lid < 1;
  const showExterior = fullExterior || props.showStreetInside;
  const people = inside ? [...world.actors.values()] : [];
  const busyKey = [...world.actors.values()]
    .flatMap((a) => (a.desk && a.state === "working" ? [a.desk.id] : []))
    .sort()
    .join(",");
  const busySet = useMemo(() => new Set(busyKey ? busyKey.split(",") : []), [busyKey]);
  const computers = useMemo(
    () =>
      new Map(
        [...stage.computers()].map(([id, name]) => {
          const picture = stage.pictures.get(name);
          return [id, { name, picture: picture ? pictureAt(stage.session!.id, picture.id) : null }];
        }),
      ),
    [stage, stage.version, world.version],
  );

  useEffect(() => {
    let current = true;
    void document.fonts.load(`600 72px ${FONT}`).then(() => current && setFont(FONT));
    return () => void (current = false);
  }, []);

  useEffect(() => {
    const clear = () => (setHovered(null), setThing(null), setDesk(null), setStorey(null));
    clear();
    const settled = setTimeout(clear, 900);
    return () => clearTimeout(settled);
  }, [props.insets, chosen, stage.outside]);

  // Disable raycasting interior furniture/people while the building roof is closed or while orbiting the camera.
  const pointing = useMemo<typeof events>(() => (store) => ({ ...events(store), filter: (hits) => (stage.lid === 1 && !dragging.current ? hits : []) }), [stage]);

  const label = (name: string) => (el: HTMLElement | null) => {
    if (el) labels.current.set(name, el);
    else labels.current.delete(name);
  };

  const handleSceneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !(e.target instanceof HTMLCanvasElement) || movedPx.current > 5) return;
    const wasHandled = handledClick.current;
    handledClick.current = false;
    if (!wasHandled) props.onEmptyClick?.();
  };

  return (
    <div
      className="scene"
      data-pointing={hovered !== null || thing !== null || desk !== null || storey !== null}
      onClick={handleSceneClick}
    >
      <Canvas
        shadows={{ type: PCFSoftShadowMap }}
        events={pointing}
        gl={{ antialias: false, powerPreference: compactGpu ? "default" : "high-performance" }}
        dpr={compactGpu ? [1, 1.35] : [1, 1.5]}
        camera={{ fov: 21, near: 2, far: FAR, position: [14, 18, 22] }}
      >
        <Rig {...props} dragging={dragging} movedPx={movedPx} handledClick={handledClick} />
        <Loop {...props} labels={labels} onRedraw={() => redraw((n) => n + 1)} />
        <Lighting inside={props.light} outside={props.daylight} stage={stage} design={props.design} showExterior={showExterior} still={props.still} powerOut={props.powerOut} />
        {showExterior && (
          <Building stage={stage} design={props.design} style={props.style} dark={isDark(props.daylight)} hovered={storey} powerOut={props.powerOut} />
        )}
        <Inside stage={stage}>
          <Room
            world={world}
            busy={busySet}
            boardLook={props.boardLook}
            boardSelectedId={props.boardSelectedId}
            news={stage.news}
            floorId={props.floorId}
            floorTitle={props.floorTitle}
            timeZone={props.timeZone}
            night={props.light.night}
            font={font}
            powerOut={props.powerOut}
            computers={computers}
            onThing={(t) => {
              if (handledClick.current) return;
              handledClick.current = true;
              props.onThing(t);
            }}
            onComputer={(name) => {
              if (handledClick.current) return;
              handledClick.current = true;
              props.onComputer(name);
            }}
            onHover={setThing}
            onDesk={setDesk}
          />
          {[...world.actors.values()].map((a) => (
            <Person
              key={a.name}
              actor={a}
              style={PEOPLE[props.style]}
              world={world}
              chosen={a.name === chosen}
              still={props.still}
              powerOut={props.powerOut}
              onChoose={() => {
                if (handledClick.current) return;
                handledClick.current = true;
                onChoose(a.name);
              }}
              onHover={(over) => setStablePerson(over ? a.name : null)}
            />
          ))}
          <OriCat
            ori={world.ori}
            still={props.still}
            powerOut={props.powerOut}
            onClick={() => {
              if (handledClick.current) return;
              handledClick.current = true;
              props.onThing("ori");
            }}
            onHover={(over) => setThing(over ? "ori" : null)}
          />
          <HoverRing thing={inside ? thing : null} desk={inside ? desk : null} world={world} />
        </Inside>
      </Canvas>
      <div className="labels">
        {outside &&
          storeys.map((f: FloorInfo, i: number) => (
            <div key={f.id} ref={label(`storey ${i}`)} className="storey">
              <button
                type="button"
                data-on={storey === f.id}
                onClick={() => props.onFloor(f.id)}
                onPointerEnter={() => setStorey(f.id)}
                onPointerLeave={() => setStorey(null)}
              >
                <i data-on={f.atWork.length > 0}>{i + 1}</i>
                <span>
                  <b>{f.name}</b>
                  {f.atWork.length > 0 ? <em>Trabajando</em> : <small>Entrar al piso</small>}
                </span>
              </button>
            </div>
          ))}
        {people.map((a) => {
          const localBubble = Boolean(a.bubble?.id.startsWith("local:"));
          const msg = a.bubble && !localBubble ? stage.history.find((f) => f.id === a.bubble!.id) : undefined;
          const internal = Boolean(a.bubble && !localBubble && !a.bubble.owner && msg?.to);
          return (
            <div key={a.name} ref={label(a.name)} className="label" data-front={hovered === a.name || a.name === chosen || a.bubble !== null} data-quiet={a.state === "done" && world.actors.size > CROWD}>
              {a.bubble ? (
                <button
                  type="button"
                  className="bubble"
                  data-owner={a.bubble.owner}
                  data-internal={internal}
                  data-local={localBubble}
                  onClick={() => (localBubble ? stage.dismissLocalBubble(a.name) : onMessage(a.bubble!.id))}
                >
                  <strong style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}>
                    {a.bubble.owner ? "Tú" : internal && msg?.to ? `${personNameEs(a.name)} → ${personNameEs(msg.to)}` : personNameEs(a.name)}
                  </strong>
                  <span>{shortBubbleText(a.bubble.text, internal ? 58 : localBubble ? 124 : 96)}</span>
                  {!internal && !localBubble && !a.bubble.owner && <i>Leer →</i>}
                </button>
              ) : (
                <button
                  type="button"
                  className="tag"
                  tabIndex={-1}
                  style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}
                  onClick={() => onChoose(a.name)}
                  onPointerEnter={() => setStablePerson(a.name)}
                  onPointerLeave={() => setStablePerson(null)}
                >
                  <span className="tag-role-dot" aria-hidden>
                    <RoleIcon role={a.role} size={11} />
                  </span>
                  {personNameEs(a.name)}
                  <StepIcon doing={a.doing} state={a.state} />
                  {hovered === a.name && a.doing && <em>{stepTextEs(a.doing)}</em>}
                </button>
              )}
            </div>
          );
        })}
        {inside && props.atBoard && !props.boardDossierOpen && stage.news.told.length > 0 && (
          <div key="board-inspect" ref={label("board-inspect")} className="label" data-front>
            <button
              type="button"
              className="board-inspect-pill"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                props.onInspectBoard?.();
              }}
            >
              <i>✦</i> Ver caminos y detalle →
            </button>
          </div>
        )}
        {inside && thing && (
          <div key={thing} ref={label(`thing ${thing}`)} className="label" data-front>
            <span className="tag" data-thing>
              <i>✦</i>{" "}
              {thing === "ori"
                ? world.ori.labelEs
                : thing === "board" && props.atBoard
                  ? "Alejar del tablero"
                  : thing === "ideas" && props.atIdeas
                    ? "Alejar del muro de post-its"
                    : thing === "retro" && props.atRetro
                      ? "Alejar del rincón gamer"
                      : things[thing]}
            </span>
          </div>
        )}
        {inside && desk && computers.has(desk) && (
          <div key={desk} ref={label(`desk ${desk}`)} className="label" data-front>
            <span className="tag" data-thing>
              <i>✦</i>{" "}
              {props.openScreen === computers.get(desk)!.name
                ? `Cerrar pantalla de ${personNameEs(computers.get(desk)!.name)}`
                : `Pantalla de ${personNameEs(computers.get(desk)!.name)}`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

function Inside({ stage, children }: { stage: Stage; children: ReactNode }) {
  const all = useRef<Group>(null!);
  useFrame(() => void (all.current.visible = stage.lid > 0));
  return <group ref={all}>{children}</group>;
}

const RING_AT: Record<Thing, [number, number, number]> = {
  door: [-8.55, 4.6, 0.52],
  board: [WALL, -5.45, 0.75],
  shelf: [4.25, -5.3, 0.85],
  ideas: [-8.48, -4.55, 0.62],
  safe: [F.safe.x, F.safe.z, 0.44],
  phone: [-6.22, -3.47, 0.36],
  retro: [F.retroCorner.x - 0.08, F.retroCorner.z, 0.82],
  ori: [TEEPEE.x, TEEPEE.z, 0.32],
  teepee: [TEEPEE.x, TEEPEE.z, 0.44],
  scratcher: [SCRATCHER.x, SCRATCHER.z, 0.44],
  perch: [WALL_PERCH.x + 0.24, WALL_PERCH.z - 0.08, 0.38],
};

function HoverRing({ thing, desk, world }: { thing: Thing | null; desk: string | null; world: World }) {
  const ringRef = useRef<Mesh>(null);
  useFrame(() => {
    if (ringRef.current && !desk && thing === "ori") {
      ringRef.current.position.set(world.ori.x, world.ori.y + 0.028, world.ori.z);
    }
  });
  let x = 0;
  let y = 0.028;
  let z = 0;
  let r = 0.6;
  if (desk) {
    const found = DESKS.find((d) => d.id === desk);
    if (!found) return null;
    x = found.x;
    z = found.z;
    r = 0.92;
  } else if (thing) {
    [x, z, r] = thing === "ori" ? [world.ori.x, world.ori.z, 0.32] : RING_AT[thing];
    if (thing === "ori") y = world.ori.y + 0.028;
    else if (thing === "perch") y = 1.28;
  } else {
    return null;
  }
  return (
    <mesh ref={ringRef} position={[x, y, z]} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[r - 0.04, r, 64]} />
      <meshBasicMaterial color="#f2a24c" transparent opacity={0.82} depthWrite={false} />
    </mesh>
  );
}

const CROWD = 8;

function Loop({ stage, style, insets, still, powerOut, labels, onRedraw, onChange, onReady }: SceneProps & { labels: RefObject<Map<string, HTMLElement>>; onRedraw(): void }) {
  const shown = useRef("");
  const version = useRef(-1);
  const drawn = useRef(0);
  const at = useMemo(() => new Vector3(), []);
  const lifted = useMemo(() => new WeakMap<HTMLElement, number>(), []);
  const { camera, size } = useThree();
  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const { world } = stage;
    if (++drawn.current === 6) onReady();
    world.still = still;
    stage.tick(delta, Boolean(powerOut));
    const now = [
      world.version,
      world.board,
      world.ori.labelEs,
      stage.outside,
      stage.lid === 0 || stage.lid === 1 ? stage.lid : "moving",
      ...[...world.actors.values()].map((a) => `${a.name} ${a.bubble?.id} ${a.state} ${a.doing} ${a.desk?.id}`),
      ...[...stage.pictures.values()].map((p) => p.id),
    ].join("|");
    if (now !== shown.current) {
      shown.current = now;
      onRedraw();
    }
    if (stage.version !== version.current) {
      version.current = stage.version;
      onChange();
    }
    const storeyWrites: Array<{ el: HTMLElement; x: number; y: number }> = [];
    for (let i = 0, lowest = Infinity; ; i++) {
      const el = labels.current.get(`storey ${i}`);
      if (!el) break;
      const eh = el.offsetHeight;
      at.set(...beside(stage, i)).project(camera);
      const y = Math.min((0.5 - at.y * 0.5) * size.height, lowest - eh / 2);
      lowest = y - eh / 2 - 5;
      storeyWrites.push({ el, x: (at.x * 0.5 + 0.5) * size.width, y });
    }
    for (let i = 0; i < storeyWrites.length; i++) {
      const s = storeyWrites[i]!;
      s.el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0) translateY(-50%)`;
    }
    const inspectEl = labels.current.get("board-inspect");
    if (inspectEl) {
      at.set(WALL, 0.71, ROOM.back + 0.14).project(camera);
      if (at.z < -1 || at.z > 1) {
        inspectEl.style.visibility = "hidden";
      } else {
        inspectEl.style.visibility = "";
        const ix = (at.x * 0.5 + 0.5) * size.width;
        const iy = (0.5 - at.y * 0.5) * size.height;
        inspectEl.style.transform = `translate3d(${ix.toFixed(1)}px, ${iy.toFixed(1)}px, 0) translate(-50%, -50%)`;
        inspectEl.style.zIndex = "250000";
      }
    }
    const placed: Array<{ el: HTMLElement; x: number; y: number; w: number; h: number; z: number; front: boolean }> = [];
    for (const [name, el] of labels.current) {
      if (name.startsWith("storey ") || name === "board-inspect") continue;
      const a = world.actors.get(name);
      if (a) {
        at.set(a.x, topOf(a, PEOPLE[style]), a.z);
      } else if (name.startsWith("desk ")) {
        const d = DESKS.find((x) => x.id === name.slice(5));
        if (!d) continue;
        at.set(d.x, 1.3, d.z);
      } else if (name === "thing ori") {
        at.set(world.ori.x, world.ori.y + 0.48, world.ori.z);
      } else if (name.startsWith("thing ")) at.set(...THING_AT[name.slice(6) as Thing]);
      else continue;
      at.project(camera);
      if (at.z < -1 || at.z > 1) {
        el.style.visibility = "hidden";
        continue;
      }
      el.style.visibility = "";
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      let x = (at.x * 0.5 + 0.5) * size.width;
      let y = (0.5 - at.y * 0.5) * size.height;
      if (a?.bubble || name.startsWith("thing ") || name.startsWith("desk ")) {
        x = Math.min(Math.max(x, w / 2 + 8), size.width - insets.right - w / 2 - 8);
        y = Math.max(y, insets.top + h + 8);
      }
      placed.push({ el, x, y, w, h, z: at.z, front: el.dataset.front === "true" });
    }
    placed.sort((a, b) => b.y - a.y);
    for (let i = 0; i < placed.length; i++) {
      const l = placed[i]!;
      let y = l.y;
      for (let j = 0; j < i; j++) {
        const other = placed[j]!;
        if (Math.abs(l.x - other.x) < (l.w + other.w) / 2 + 3 && y > other.y - other.h - 3 && y - l.h < other.y) {
          y = other.y - other.h - 3;
        }
      }
      const prevUp = lifted.get(l.el) ?? 0;
      const up = prevUp + (l.y - y - prevUp) * Math.min(1, delta * 14);
      lifted.set(l.el, up);
      l.y = l.y - up;
      l.el.style.transform = `translate3d(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      const zStr = String(Math.round((1 - l.z) * 1e5) + (l.front ? 1e5 : 0));
      if (l.el.style.zIndex !== zStr) l.el.style.zIndex = zStr;
    }
  });
  return null;
}

const MIDDLE = new Vector3(0, 0.6, 0);
const UP = new Vector3(0, 1, 0);
const direction = (width: number, height: number) =>
  width < height * 0.9 ? new Vector3().setFromSphericalCoords(1, 0.72, 1.12) : new Vector3().setFromSphericalCoords(1, 1.0, 0.62);

interface Whole {
  middle: Vector3;
  from: Vector3;
  corners: Vector3[];
  even: boolean;
}

const cornersOf = (xs: number[], ys: number[], zs: number[]) =>
  xs.flatMap((x) => ys.flatMap((y) => zs.map((z) => new Vector3(x, y, z))));
const OPEN_FLOOR = cornersOf([ROOM.left - 0.3, ROOM.right + 0.3], [-0.6, ROOM.height + 0.3], [ROOM.back - 0.3, ROOM.front + 0.3]);
const OUTSIDE = new Vector3().setFromSphericalCoords(1, 1.2, 0.66);

function wholeOf(stage: Stage, design: DesignId, width: number, height: number): Whole {
  if (!stage.outside) return { middle: MIDDLE, from: direction(width, height), corners: OPEN_FLOOR, even: false };
  const [low, high] = [groundOf(stage), heightOf(stage, design)];
  const land = cornersOf([LAND.x - LAND.w, LAND.x + LAND.w], [low - 0.5], [LAND.z - LAND.d, LAND.z + LAND.d]);
  return {
    middle: new Vector3(0, low + high / 2, 0),
    from: OUTSIDE,
    corners: [...land, ...cornersOf([-X - 1.2, X + 1.2], [low + high], [-Z - 1.2, Z + 1.2])],
    even: true,
  };
}

const AT_BOARD = { middle: new Vector3(WALL, 1.4, ROOM.back + 0.08), from: new Vector3().setFromSphericalCoords(1, 1.44, 0.0) };
const AROUND_BOARD = { wide: 3.55, high: 2.02 };
const AT_IDEAS = { middle: new Vector3(ROOM.left + 0.06, 1.51, -4.55), from: new Vector3().setFromSphericalCoords(1, 1.48, Math.PI / 2) };
const AROUND_IDEAS = { wide: 2.05, high: 1.48 };
const AT_RETRO = { middle: new Vector3(6.65, 0.72, 2.35), from: new Vector3().setFromSphericalCoords(1, 1.16, -0.72) };
const AROUND_RETRO = { wide: 3.1, high: 2.05 };

function Rig({
  stage,
  design,
  insets,
  chosen,
  facing,
  atIdeas,
  atRetro,
  still,
  home,
  onMoved,
  dragging,
  movedPx,
  handledClick,
}: Pick<SceneProps, "stage" | "design" | "insets" | "chosen" | "facing" | "atIdeas" | "atRetro" | "still" | "home" | "onMoved"> & {
  dragging: RefObject<boolean>;
  movedPx: RefObject<number>;
  handledClick: RefObject<boolean>;
}) {
  const { gl, size } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const controls = useRef<OrbitControls | null>(null);
  const goal = useRef<{ name: string | null } | null>({ name: null });
  const offset = useRef({ x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 });
  const first = useRef(true);
  const opening = useRef(0);
  const level = useRef(stage.level);
  const lift = useRef(0);
  const { outside } = stage;

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    controls.current = c;
    c.target.copy(MIDDLE);
    c.enableDamping = true;
    c.dampingFactor = 0.1;
    c.rotateSpeed = 0.42;
    c.zoomSpeed = 0.65;
    c.panSpeed = 0.6;
    c.minDistance = 6;
    c.maxDistance = FURTHEST;
    c.minPolarAngle = 0.35;
    c.maxPolarAngle = 1.35;
    // Rotación libre de 360° en horizontal alrededor del estudio.
    c.minAzimuthAngle = -Infinity;
    c.maxAzimuthAngle = Infinity;
    camera.position.copy(direction(size.width, size.height)).multiplyScalar(40).add(MIDDLE);
    if (!still) opening.current = 1;
    const el = gl.domElement;
    let down: { x: number; y: number } | null = null;
    const taken = () => {
      const hadAuto = goal.current !== null || opening.current > 0 || lift.current !== 0;
      goal.current = null;
      opening.current = 0;
      lift.current = 0;
      if (hadAuto) onMoved(true);
    };
    const press = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
      movedPx.current = 0;
      handledClick.current = false;
    };
    const move = (e: PointerEvent) => {
      if (!down) return;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (dist > movedPx.current) movedPx.current = dist;
      if (dist > 3) {
        dragging.current = true;
        taken();
      }
    };
    const release = () => {
      down = null;
      dragging.current = false;
    };
    el.addEventListener("pointerdown", press);
    el.addEventListener("wheel", taken, { passive: true });
    addEventListener("pointermove", move);
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
    addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      c.dispose();
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("wheel", taken);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
      removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, [camera, gl, onMoved, dragging, movedPx, handledClick]);

  useEffect(() => {
    goal.current = { name: chosen };
    onMoved(false);
  }, [chosen, facing, atIdeas, atRetro, home, outside, design, onMoved]);
  useEffect(() => void (goal.current ??= first.current ? { name: null } : null), [size.width, size.height]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const c = controls.current;
    if (!c) return;
    const closeup = (facing || Boolean(atIdeas)) && !stage.outside;
    c.maxPolarAngle = closeup ? 1.52 : goal.current ? Math.max(1.35, c.getPolarAngle() + 0.02) : 1.35;
    c.minDistance = atIdeas && !stage.outside ? 2.6 : facing && !stage.outside ? 4.5 : 6;
    if (level.current !== stage.level) {
      const by = (level.current - stage.level) * LEVEL;
      level.current = stage.level;
      camera.position.y += by;
      c.target.y += by;
      lift.current += by;
    }
    const ease = first.current || still ? 1 : 1 - Math.exp(-delta * (stage.lid < 1 ? 3.8 : 5));
    const o = offset.current;
    o.x += ((insets.right - insets.left) / 2 - o.x) * ease;
    o.y += ((insets.bottom - insets.top) / 2 - o.y) * ease;
    camera.setViewOffset(size.width, size.height, o.x, o.y, size.width, size.height);
    if (goal.current) {
      lift.current = 0;
      const a = goal.current.name === null ? undefined : !stage.outside ? stage.world.actors.get(goal.current.name) : undefined;
      const freeW = Math.max(120, size.width - insets.right - insets.left);
      const freeH = Math.max(120, size.height - insets.top - insets.bottom);
      const perMeter = size.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
      const whole = wholeOf(stage, design, size.width, size.height);
      const all =
        atIdeas && !stage.outside
          ? { middle: AT_IDEAS.middle, distance: Math.max((AROUND_IDEAS.wide * perMeter) / freeW, (AROUND_IDEAS.high * perMeter) / freeH, 3.8) }
          : facing && !stage.outside
            ? { middle: AT_BOARD.middle, distance: Math.max((AROUND_BOARD.wide * perMeter) / freeW, (AROUND_BOARD.high * perMeter) / freeH, 6.2) }
            : atRetro && !stage.outside
              ? { middle: AT_RETRO.middle, distance: Math.max((AROUND_RETRO.wide * perMeter) / freeW, (AROUND_RETRO.high * perMeter) / freeH, 9.2) }
              : fit(whole, freeW, freeH, size.height, camera.fov);
      const target = a ? new Vector3(a.x, 0.8, a.z) : all.middle;
      const distance = a ? 18.5 : all.distance;
      const from = camera.position.clone().sub(c.target);
      const desiredFrom = atIdeas && !stage.outside ? AT_IDEAS.from : facing && !stage.outside ? AT_BOARD.from : atRetro && !stage.outside ? AT_RETRO.from : whole.from;
      if (!a) from.normalize().lerp(desiredFrom, ease).setLength(camera.position.distanceTo(c.target));
      c.target.lerp(target, ease);
      from.setLength(from.length() + (distance - from.length()) * ease);
      camera.position.copy(c.target).add(from);
      if (!a && c.target.distanceToSquared(target) < 1e-4 && Math.abs(from.length() - distance) < 0.01 && from.clone().normalize().distanceToSquared(desiredFrom) < 1e-4) {
        goal.current = null;
      }
    } else if (lift.current !== 0) {
      const step = still || Math.abs(lift.current) < 0.002 ? lift.current : lift.current * (1 - Math.exp(-delta * 6.5));
      camera.position.y -= step;
      c.target.y -= step;
      lift.current -= step;
    }
    first.current = false;
    if (opening.current > 0) {
      if (!stage.shut) opening.current = Math.max(0, opening.current - delta / 0.65);
      const far = opening.current ** 3;
      const whole = wholeOf(stage, design, size.width, size.height);
      const to = fit(whole, Math.max(120, size.width - insets.right - insets.left), Math.max(120, size.height - insets.top - insets.bottom), size.height, camera.fov);
      camera.position.copy(whole.from.clone().applyAxisAngle(UP, -0.5 * far)).multiplyScalar(to.distance * (1 + far * 0.35)).add(to.middle);
    }
    c.update();
    camera.updateMatrixWorld();
  });
  return null;
}

function fit({ from, middle, corners, even }: Whole, width: number, height: number, full: number, fov: number): { middle: Vector3; distance: number } {
  const perPixel = (2 * Math.tan((fov * Math.PI) / 360)) / full;
  const right = new Vector3().crossVectors(UP, from).normalize();
  const up = new Vector3().crossVectors(from, right);
  const at = middle.clone();
  let distance = 18;
  for (const [axis, half] of [[right, (width / 2) * perPixel], [up, (height / 2) * perPixel]] as const) {
    const reach = (side: number) => Math.max(...corners.map((c) => c.clone().sub(middle)).map((c) => (side * c.dot(axis)) / half + c.dot(from)));
    const [a, b] = [reach(1), reach(-1)];
    distance = Math.max(distance, even ? (a + b) / 2 : Math.max(a, b));
    if (even) at.addScaledVector(axis, (half * (a - b)) / 2);
  }
  return { middle: at, distance: Math.min(distance, FURTHEST) };
}

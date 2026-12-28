import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { BackSide, Color, NeutralToneMapping, PMREMGenerator, ShaderMaterial, SphereGeometry, Vector3, type DirectionalLight, type HemisphereLight, type Mesh, type PerspectiveCamera, type PointLight } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { DesignId } from "../world/designs.ts";
import { mix, type Light } from "../world/light.ts";
import { DESKS, LEVEL, ROOM } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { groundOf, heightOf, lampsOf } from "./Building.tsx";
import { mood, setMood } from "./building/materials.ts";
import { LAND } from "./building/shapes.tsx";
import { drawn } from "./kit.tsx";
import { Picture } from "./picture.ts";

/**
 * Compact 4-light pooled pointLight rig (instead of 11 permanent pointLights):
 * Three.js evaluates every mounted pointLight on every MeshPhysicalMaterial
 * fragment even at intensity 0, so keeping a fixed pool of 4 pointLights cuts
 * fragment shader cost dramatically with zero shader recompilations.
 */
const POOL_LIGHTS = 4;
const WARM = "#ffcb97";
const OUTSIDE = "#ffc98a";
const HOUSE_SPOTS: ReadonlyArray<{ at: [number, number, number]; strength: number; reach: number }> = [
  { at: [-4.75, 1.75, 2.3], strength: 8.5, reach: 7.5 },
  { at: [4.4, 1.6, -5.1], strength: 5.2, reach: 7.2 },
  { at: [-7.8, 1.65, 1.4], strength: 4.8, reach: 6.8 },
  { at: [7.35, 1.38, -2.25], strength: 3.2, reach: 6.5 },
];

const lampOf = (desk: { x: number; z: number; face: number }) => new Vector3(desk.x + Math.sin(desk.face) * 0.2, 1.72, desk.z + Math.cos(desk.face) * 0.2);

interface Spot {
  of: object;
  at: Vector3;
  strength: number;
  reach: number;
  color: string;
}

export interface LightingProps {
  inside: Light;
  outside: Light;
  stage: Stage;
  design: DesignId;
  showExterior: boolean;
  still: boolean;
}

export function Lighting({ inside, outside, stage, design, showExterior, still }: LightingProps) {
  const { world } = stage;
  const { gl, scene } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const key = useRef<DirectionalLight>(null!);
  const fill = useRef<HemisphereLight>(null!);
  const pool = useRef<Array<PointLight | null>>([]);
  const stands = useRef<object[]>([]);
  const goal = useMemo(() => [inside, outside] as const, [inside, outside]);
  const change = useRef({ from: goal, to: goal, done: 1, now: goal });
  const pictures = useRef(0);
  const lastDrawMs = useRef(0);
  const lastActiveMs = useRef(0);
  const ground = useRef<Mesh>(null!);
  const whole = useRef(-1);
  const picture = useMemo(() => new Picture(), []);
  const houseVecs = useMemo(() => HOUSE_SPOTS.map((h) => ({ ref: h, vec: new Vector3(...h.at) })), []);
  const backdrop = useMemo(
    () =>
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: { near: { value: new Color() }, far: { value: new Color() }, view: { value: 1 } },
        vertexShader: "varying vec4 p; void main() { p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position = p.xyww; }",
        fragmentShader: "varying vec4 p; uniform vec3 near, far; uniform float view; void main() { vec2 q = p.xy / p.w * vec2(min(view, 1.7), 1.) * vec2(.62, .9) + vec2(0., .12); float d = smoothstep(0., 1.25, length(q)); gl_FragColor = vec4(mix(near, far, d), 1.); }",
      }),
    [],
  );

  useEffect(() => {
    const wake = () => {
      lastActiveMs.current = performance.now();
    };
    wake();
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("wheel", wake, { passive: true });
    window.addEventListener("keydown", wake, { passive: true });
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("wheel", wake);
      window.removeEventListener("keydown", wake);
    };
  }, []);

  useEffect(() => {
    gl.toneMapping = NeutralToneMapping;
    gl.shadowMap.autoUpdate = false;
    const maker = new PMREMGenerator(gl);
    const room = maker.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = room.texture;
    maker.dispose();
    return () => {
      scene.environment = null;
      room.dispose();
      picture.dispose();
    };
  }, [gl, scene, picture]);

  useFrame((_, delta) => {
    const nowMs = performance.now();
    let anyoneMoving = world.ori.walking || world.ori.jumping || stage.lid > 0 && stage.lid < 1;
    if (!anyoneMoving) {
      for (const a of world.actors.values()) {
        if (a.path.length > 0 || a.bubble !== null || a.state === "working") {
          anyoneMoving = true;
          break;
        }
      }
    }
    const c = change.current;
    if (c.to !== goal) Object.assign(c, { from: c.now, to: goal, done: 0 });
    const quiet = !anyoneMoving && c.done >= 1 && nowMs - lastActiveMs.current > 8_000;
    // Cap at ~60 FPS when active (avoids 120/144Hz GPU burn) and ~30 FPS when quiet/idle.
    const minIntervalMs = quiet ? 31 : 15;
    if (nowMs - lastDrawMs.current < minIntervalMs) return;
    lastDrawMs.current = nowMs;

    if (c.done < 1) {
      c.done = Math.min(1, c.done + delta / 1.8);
      const t = c.done * c.done * (3 - 2 * c.done);
      c.now = [mix(c.from[0], c.to[0], t), mix(c.from[1], c.to[1], t)];
    }
    const to = stage.outside ? 1 : 0;
    const k = (whole.current = whole.current < 0 || Math.abs(to - whole.current) < 0.002 ? to : whole.current + (to - whole.current) * Math.min(1, delta * 5));
    const l = k === 0 ? c.now[0] : k === 1 ? c.now[1] : mix(c.now[0], c.now[1], k);
    const dark = Math.min(1, l.night * 1.25);
    // Pause street pedestrian simulation if exterior isn't visible at all.
    if (showExterior) {
      setMood(dark, l.sky);
      if (!still) mood.time.value += Math.min(delta, 0.1);
    }
    const [a, h] = [(l.around * Math.PI) / 180, (l.height * Math.PI) / 180];
    key.current.position.set(Math.cos(a) * Math.cos(h), Math.sin(h), -Math.sin(a) * Math.cos(h)).multiplyScalar(26 + 14 * k);
    const [low, high] = [groundOf(stage), heightOf(stage, design)];
    ground.current.position.y = showExterior ? low - 0.75 : -1.15;
    const middle = (low + high / 2) * k;
    key.current.position.y += middle;
    key.current.target.position.y = middle;
    key.current.target.updateMatrixWorld();
    const eye = key.current.shadow.camera;
    const [across, up] = [13 + 6 * k, 11 + (2 + high / 2) * k];
    if (Math.abs(eye.top - up) > 0.01) {
      Object.assign(eye, { left: -across, right: across, top: up, bottom: -up, far: 48 + (32 + high) * k });
      eye.updateProjectionMatrix();
    }
    key.current.color.set(l.key);
    key.current.intensity = l.keyStrength;
    fill.current.color.set(l.sky);
    fill.current.groundColor.set(l.ground);
    fill.current.intensity = l.fill;
    scene.environmentIntensity = l.shine;
    backdrop.uniforms.near!.value.set(l.near);
    backdrop.uniforms.far!.value.set(l.far);
    backdrop.uniforms.view!.value = camera.aspect;

    let spots: Spot[];
    if (stage.lid > 0.5) {
      const fade = stage.lid * 2 - 1;
      const busySpots: Spot[] = [];
      for (const d of DESKS) {
        for (const actor of world.actors.values()) {
          if (actor.desk === d && actor.state === "working") {
            busySpots.push({ of: d, at: lampOf(d), strength: 6 * l.lamps * fade, reach: 6.5, color: WARM });
            break;
          }
        }
      }
      const ambientSpots: Spot[] = houseVecs.map(({ ref, vec }) => ({
        of: ref,
        at: vec,
        strength: ref.strength * l.lamps * stage.lid,
        reach: ref.reach,
        color: WARM,
      }));
      spots = [...busySpots, ...ambientSpots].slice(0, POOL_LIGHTS);
    } else {
      spots = lampsOf(stage, design)
        .slice(0, POOL_LIGHTS)
        .map((o) => ({
          of: o,
          at: new Vector3(o.at[0], low + o.at[1] + (o.up ? Math.max(1, stage.storeys.length) * LEVEL : 0), o.at[2]),
          strength: o.strength * dark * (1 - stage.lid * 2),
          reach: o.reach,
          color: o.color ?? OUTSIDE,
        }));
    }

    pool.current.forEach((lamp, i) => {
      if (!lamp) return;
      const spot = spots[i];
      const there = spot !== undefined && stands.current[i] === spot.of;
      lamp.intensity += ((there ? spot.strength : 0) - lamp.intensity) * Math.min(1, delta * 7);
      if (!spot || (!there && lamp.intensity >= 0.08)) return;
      stands.current[i] = spot.of;
      lamp.position.copy(spot.at);
      lamp.distance = spot.reach;
      lamp.color.set(spot.color);
    });

    const shadowStride = anyoneMoving || c.done < 1 || k > 0 && k < 1 ? 6 : 24;
    gl.shadowMap.needsUpdate = pictures.current++ % shadowStride === 0;
    picture.take(gl, scene, camera, (0.35 + l.night * 0.65) * (1 - k) + (0.1 + dark * 0.75) * k);
  }, 1);

  return (
    <>
      <hemisphereLight ref={fill} />
      <directionalLight
        ref={key}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
        shadow-radius={2.6}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
        shadow-camera-near={4}
        shadow-camera-far={48}
      />
      {Array.from({ length: POOL_LIGHTS }, (_, i) => (
        <pointLight key={i} ref={(el) => void (pool.current[i] = el)} color={WARM} intensity={0} distance={7} decay={1.6} position={[0, 1.5, 0]} />
      ))}
      <mesh geometry={useMemo(() => new SphereGeometry(1, 16, 12), [])} material={backdrop} renderOrder={-10} frustumCulled={false} />
      <Ground at={ground} wide={showExterior} />
    </>
  );
}

function Ground({ at, wide }: { at: RefObject<Mesh>; wide: boolean }) {
  const shadow = useMemo(
    () =>
      drawn(512, 384, (c) => {
        c.filter = "blur(34px)";
        c.fillStyle = "rgba(0,0,0,.75)";
        c.fillRect(92, 84, 328, 216);
      }),
    [],
  );
  const [w, d] = wide
    ? [(LAND.w * 2 * 512) / 328, (LAND.d * 2 * 384) / 216]
    : [((ROOM.right - ROOM.left) * 512) / 328, ((ROOM.front - ROOM.back) * 384) / 216];
  return (
    <mesh ref={at} rotation-x={-Math.PI / 2} position={wide ? [LAND.x, 0, LAND.z] : [0.5, -1.15, 0.5]} renderOrder={-5}>
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial map={shadow} transparent opacity={wide ? 0.3 : 0.48} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

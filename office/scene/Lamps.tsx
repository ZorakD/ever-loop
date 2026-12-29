import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import { BackSide, CylinderGeometry, Euler, Group, MeshBasicMaterial, Quaternion, SphereGeometry, Vector3 } from "three";
import { fuse, LIVE } from "./fuse.ts";
import { Box, drawn, once, paint, Rod, type Finish, type Vec } from "./kit.tsx";

const HEKTAR_DARK = "#2b2e33";
const HEKTAR_BLACK = "#1a1c20";
const TRIPOD_WALNUT = "#6f4726";
const SPOT_BODY = "#22252b";
const SPOT_HW = "#15181d";

const UP = new Vector3(0, 1, 0);

/** Halo cálido sutil sobre el piso (sin encandilar). */
const softFloorHalo = () =>
  once("soft-floor-halo", () => {
    const map = drawn(256, 256, (c) => {
      const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, "rgba(255,198,132,.46)");
      g.addColorStop(0.45, "rgba(255,186,114,.16)");
      g.addColorStop(1, "rgba(255,176,100,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    });
    return new MeshBasicMaterial({
      map,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  });

const innerReflectorMat = (color: string, glow: number) =>
  once(`lamp-inner-back ${color} ${glow}`, () => {
    const m = paint(color, "matte", glow).clone();
    m.side = BackSide;
    return m;
  });

const lowSphere = (r: number) => once(`lamp-sphere ${r}`, () => new SphereGeometry(r, 14, 10));

function Leg({
  from,
  to,
  r,
  topR,
  color,
  finish = "wood",
  castShadow = true,
}: {
  from: Vec;
  to: Vec;
  r: number;
  topR?: number;
  color: string;
  finish?: Finish;
  castShadow?: boolean;
}) {
  const { mid, rot, geo } = useMemo(() => {
    const a = new Vector3(...from);
    const b = new Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const m: Vec = [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2];
    const e = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(UP, dir.normalize()));
    const rTuple: Vec = [e.x, e.y, e.z];
    const rt = topR ?? r * 0.9;
    const g = once(`lamp-leg ${r} ${rt} ${len.toFixed(4)}`, () => new CylinderGeometry(rt, r, len, 8));
    return { mid: m, rot: rTuple, geo: g };
  }, [from[0], from[1], from[2], to[0], to[1], to[2], r, topR]);

  return <mesh castShadow={castShadow} receiveShadow={castShadow} position={mid} rotation={rot} geometry={geo} material={paint(color, finish)} />;
}

/** Cabezal individual tipo campana de la IKEA HEKTAR con abrazadera, brazo y reflector interior blanco cálido. */
function HektarSpotHead({ y, yaw, tilt }: { y: number; yaw: number; tilt: number }) {
  const outerBell = once("hektar-outer-bell", () => new CylinderGeometry(0.056, 0.092, 0.098, 16, 1, true));
  const outerLip = once("hektar-outer-lip", () => new CylinderGeometry(0.094, 0.092, 0.008, 16, 1, true));
  const innerBell = once("hektar-inner-bell", () => new CylinderGeometry(0.053, 0.089, 0.095, 16, 1, true));

  return (
    <group position={[0, y, 0]} rotation-y={yaw}>
      {/* Abrazadera en el tubo central + mariposa trasera */}
      <Rod at={[0, -0.018, 0]} r={0.0185} h={0.036} color={HEKTAR_BLACK} finish="metal" sides={10} />
      <Box at={[0, -0.008, -0.023]} size={[0.022, 0.016, 0.012]} color={HEKTAR_BLACK} finish="metal" round={0.003} />
      {/* Brazo horizontal + rótula articulada */}
      <Leg from={[0, 0, 0.014]} to={[0, 0, 0.096]} r={0.0065} topR={0.0065} color={HEKTAR_BLACK} finish="metal" />
      <mesh position={[0, 0, 0.098]} geometry={lowSphere(0.0135)} material={paint(HEKTAR_BLACK, "metal")} />
      <Box at={[0.015, -0.006, 0.098]} size={[0.012, 0.018, 0.008]} color={HEKTAR_BLACK} finish="metal" round={0.002} />

      {/* Campana industrial escalonada orientada hacia afuera y abajo (-y local rotado con tilt negativo) */}
      <group position={[0, 0, 0.114]} rotation-x={tilt}>
        <mesh position={[0, 0.048, 0]} scale={[1, 0.65, 1]} geometry={lowSphere(0.036)} material={paint(HEKTAR_DARK, "satin")} castShadow />
        <Rod at={[0, 0.006, 0]} r={0.039} top={0.035} h={0.044} color={HEKTAR_DARK} finish="satin" sides={14} />
        <Rod at={[0, -0.012, 0]} r={0.056} top={0.039} h={0.018} color={HEKTAR_DARK} finish="satin" sides={16} />
        <mesh position={[0, -0.061, 0]} geometry={outerBell} material={paint(HEKTAR_DARK, "satin")} castShadow receiveShadow />
        <mesh position={[0, -0.109, 0]} geometry={outerLip} material={paint(HEKTAR_DARK, "satin")} />
        {/* Interior esmaltado blanco cálido + bombillo E14 ópalo */}
        <mesh position={[0, -0.061, 0]} geometry={innerBell} material={innerReflectorMat("#fff1d6", 0.92)} />
        <Rod at={[0, -0.016, 0]} r={0.052} h={0.003} color="#fff1d6" finish="matte" glow={0.95} sides={14} castShadow={false} />
        <mesh position={[0, -0.046, 0]} scale={[0.88, 1.24, 0.88]} geometry={lowSphere(0.024)} material={paint("#ffe4b5", "matte", 1.85)} />
      </group>
    </group>
  );
}

/** REFERENCIA 1 · IKEA HEKTAR — Lámpara de pie gris oscuro con 3 spots industriales alternados. */
function HektarThreeSpotLamp({ at, turn = 0 }: { at: Vec; turn?: number }) {
  return (
    <group position={at} rotation-y={turn}>
      <mesh position={[0, 0.004, 0.14]} rotation-x={-Math.PI / 2} material={softFloorHalo()} userData={LIVE}>
        <planeGeometry args={[1.35, 1.35]} />
      </mesh>
      {/* Base pesada redonda gris carbón mate + poste vertical esbelto */}
      <Rod at={[0, 0, 0]} r={0.148} h={0.026} color={HEKTAR_DARK} finish="satin" sides={20} />
      <Rod at={[0, 0.026, 0]} r={0.148} top={0.138} h={0.006} color={HEKTAR_DARK} finish="satin" sides={20} />
      <Rod at={[0, 0.032, 0]} r={0.0115} h={1.68} color={HEKTAR_DARK} finish="metal" sides={10} />
      <Rod at={[0, 1.712, 0]} r={0.013} h={0.012} color={HEKTAR_BLACK} finish="metal" sides={10} />

      {/* 3 spots alternados en altura y dirección, tal cual el modelo IKEA Hektar */}
      <HektarSpotHead y={0.96} yaw={-1.15} tilt={-0.64} />
      <HektarSpotHead y={1.29} yaw={0.95} tilt={-0.62} />
      <HektarSpotHead y={1.61} yaw={-1.32} tilt={-0.44} />

      {/* Cable fino negro bajando con caída natural entre las abrazaderas */}
      <Leg from={[-0.016, 1.59, 0.008]} to={[0.022, 1.44, 0.012]} r={0.0022} topR={0.0022} color={HEKTAR_BLACK} finish="satin" castShadow={false} />
      <Leg from={[0.022, 1.44, 0.012]} to={[0.016, 1.28, 0.01]} r={0.0022} topR={0.0022} color={HEKTAR_BLACK} finish="satin" castShadow={false} />
      <Leg from={[0.016, 1.27, 0.01]} to={[-0.02, 1.11, 0.012]} r={0.0022} topR={0.0022} color={HEKTAR_BLACK} finish="satin" castShadow={false} />
      <Leg from={[-0.02, 1.11, 0.012]} to={[-0.015, 0.95, 0.008]} r={0.0022} topR={0.0022} color={HEKTAR_BLACK} finish="satin" castShadow={false} />
    </group>
  );
}

/** REFERENCIA 2 · Reflector de cine Fresnel con 4 aletas (barn doors) sobre trípode de madera nogal. */
function CinemaTripodLamp({ at, turn = 0 }: { at: Vec; turn?: number }) {
  const angles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3] as const;
  const barrelGeo = once("cinema-barrel", () => new CylinderGeometry(0.086, 0.086, 0.185, 18));
  const rearCapGeo = once("cinema-rear-cap", () => new CylinderGeometry(0.072, 0.084, 0.032, 16));
  const ribGeo = once("cinema-rib", () => new CylinderGeometry(0.091, 0.091, 0.013, 18));
  const bezelGeo = once("cinema-bezel", () => new CylinderGeometry(0.093, 0.093, 0.018, 18, 1, true));
  const innerDishGeo = once("cinema-inner-dish", () => new CylinderGeometry(0.048, 0.08, 0.056, 16, 1, true));
  const lensGeo = once("cinema-fresnel-lens", () => new CylinderGeometry(0.076, 0.076, 0.006, 16));

  return (
    <group position={at} rotation-y={turn}>
      <mesh position={[0, 0.004, 0.22]} rotation-x={-Math.PI / 2} material={softFloorHalo()} userData={LIVE}>
        <planeGeometry args={[1.45, 1.45]} />
      </mesh>

      {/* Cabezal superior del trípode + anillo tensor central de 3 brazos */}
      <Rod at={[0, 1.12, 0]} r={0.044} top={0.038} h={0.036} color={SPOT_HW} finish="metal" sides={12} />
      <Rod at={[0, 0.475, 0]} r={0.017} h={0.012} color={SPOT_HW} finish="metal" sides={10} />

      {/* 3 patas de madera nogal con doble riel ranurado arriba, abrazadera metálica media y extensión inferior */}
      {angles.map((a) => {
        const [rx, rz] = [Math.cos(a), Math.sin(a)];
        const [tx, tz] = [-Math.sin(a), Math.cos(a)];
        return (
          <group key={a}>
            {([-1, 1] as const).map((s) => (
              <Leg
                key={s}
                from={[rx * 0.152 + tx * s * 0.0125, 0.485, rz * 0.152 + tz * s * 0.0125]}
                to={[rx * 0.037 + tx * s * 0.0105, 1.13, rz * 0.037 + tz * s * 0.0105]}
                r={0.0085}
                topR={0.008}
                color={TRIPOD_WALNUT}
                finish="wood"
              />
            ))}
            {/* Herraje superior + abrazadera telescópica central + tirante metálico horizontal */}
            <Box at={[rx * 0.039, 1.118, rz * 0.039]} size={[0.028, 0.03, 0.038]} color={SPOT_HW} finish="metal" round={0.003} rotation-y={-a} />
            <Box at={[rx * 0.152, 0.468, rz * 0.152]} size={[0.032, 0.042, 0.042]} color={SPOT_HW} finish="metal" round={0.004} rotation-y={-a} />
            <Leg from={[0, 0.481, 0]} to={[rx * 0.148, 0.486, rz * 0.148]} r={0.0036} topR={0.0036} color={SPOT_HW} finish="metal" />
            {/* Pata inferior extensible de madera + puntera metálica negra */}
            <Leg from={[rx * 0.242, 0.022, rz * 0.242]} to={[rx * 0.152, 0.485, rz * 0.152]} r={0.0095} topR={0.011} color={TRIPOD_WALNUT} finish="wood" />
            <Leg from={[rx * 0.248, 0, rz * 0.248]} to={[rx * 0.242, 0.024, rz * 0.242]} r={0.0065} topR={0.009} color={SPOT_HW} finish="metal" />
          </group>
        );
      })}

      {/* Horquilla metálica en U (yoke) con perillas laterales */}
      <Rod at={[0, 1.156, 0]} r={0.014} h={0.034} color={SPOT_HW} finish="metal" sides={8} />
      <Box at={[0, 1.188, 0]} size={[0.236, 0.016, 0.024]} color={SPOT_HW} finish="metal" round={0.003} />
      {([-1, 1] as const).map((s) => (
        <group key={s}>
          <Box at={[s * 0.111, 1.188, 0]} size={[0.014, 0.172, 0.024]} color={SPOT_HW} finish="metal" round={0.003} />
          <mesh position={[s * 0.125, 1.335, 0]} scale={[0.7, 1, 1]} geometry={lowSphere(0.017)} material={paint(SPOT_HW, "metal")} />
        </group>
      ))}

      {/* Tambor Fresnel inclinado ligeramente hacia el estudio + 4 aletas cortaflujo (barn doors) */}
      <group position={[0, 1.335, 0]} rotation-x={0.2}>
        <group rotation-x={Math.PI / 2}>
          <mesh position={[0, -0.008, 0]} geometry={barrelGeo} material={paint(SPOT_BODY, "satin")} castShadow receiveShadow />
          <mesh position={[0, -0.114, 0]} geometry={rearCapGeo} material={paint(SPOT_BODY, "satin")} castShadow />
          {([-0.072, -0.008, 0.056] as const).map((ry) => (
            <mesh key={ry} position={[0, ry, 0]} geometry={ribGeo} material={paint(SPOT_HW, "metal")} />
          ))}
          <mesh position={[0, 0.09, 0]} geometry={bezelGeo} material={paint(SPOT_HW, "metal")} />
          {/* Reflector interior ámbar dorado + lente Fresnel cálida */}
          <mesh position={[0, 0.068, 0]} geometry={innerDishGeo} material={innerReflectorMat("#f59e38", 1.15)} />
          <mesh position={[0, 0.078, 0]} geometry={lensGeo} material={paint("#ffc76e", "satin", 1.05)} />
        </group>
        <mesh position={[0, 0, -0.13]} scale={[1, 1, 0.35]} geometry={lowSphere(0.07)} material={paint(SPOT_BODY, "satin")} />
        <mesh position={[0, 0, 0.068]} scale={[1, 1, 0.65]} geometry={lowSphere(0.035)} material={paint("#ffe9bf", "matte", 2.1)} />

        {/* 4 aletas metálicas abiertas hacia afuera (izquierda, derecha, superior, inferior) */}
        <group position={[-0.088, 0, 0.096]} rotation-y={-0.62}>
          <Box at={[0, -0.072, 0.058]} size={[0.006, 0.144, 0.114]} color={SPOT_HW} finish="satin" round={0.002} />
          <Box at={[0.0035, -0.066, 0.056]} size={[0.002, 0.132, 0.104]} color="#6b451e" finish="satin" glow={0.22} round={0.001} castShadow={false} />
        </group>
        <group position={[0.088, 0, 0.096]} rotation-y={0.62}>
          <Box at={[0, -0.072, 0.058]} size={[0.006, 0.144, 0.114]} color={SPOT_HW} finish="satin" round={0.002} />
          <Box at={[-0.0035, -0.066, 0.056]} size={[0.002, 0.132, 0.104]} color="#6b451e" finish="satin" glow={0.22} round={0.001} castShadow={false} />
        </group>
        <group position={[0, 0.088, 0.096]} rotation-x={-0.55}>
          <Box at={[0, 0, 0.048]} size={[0.134, 0.006, 0.094]} color={SPOT_HW} finish="satin" round={0.002} />
        </group>
        <group position={[0, -0.088, 0.096]} rotation-x={0.58}>
          <Box at={[0, -0.006, 0.048]} size={[0.134, 0.006, 0.094]} color={SPOT_HW} finish="satin" round={0.002} />
        </group>
      </group>
    </group>
  );
}

const POS_LEFT_LOUNGE: Vec = [-7.95, 0, 3.42];
const POS_RIGHT_SET: Vec = [7.85, 0, -2.4];

export function StudioFloorLamps({ powerOut = false }: { powerOut?: boolean }) {
  const root = useRef<Group>(null!);
  const powerRef = useRef(1);
  useLayoutEffect(() => {
    if (!root.current) return;
    const undo = fuse(root.current);
    return () => {
      softFloorHalo().opacity = 0.25;
      innerReflectorMat("#fff1d6", 0.92).emissiveIntensity = 0.92;
      innerReflectorMat("#f59e38", 1.15).emissiveIntensity = 1.15;
      undo();
    };
  }, []);

  useFrame((_, rawDelta) => {
    const target = powerOut ? 0 : 1;
    if (powerRef.current === target) return;
    const delta = Math.min(rawDelta, 0.05);
    const next = Math.abs(target - powerRef.current) < 0.002 ? target : powerRef.current + (target - powerRef.current) * Math.min(1, delta * 6.5);
    powerRef.current = next;
    softFloorHalo().opacity = 0.25 * next;
    innerReflectorMat("#fff1d6", 0.92).emissiveIntensity = 0.92 * next;
    innerReflectorMat("#f59e38", 1.15).emissiveIntensity = 1.15 * next;
  });

  return (
    <group ref={root} userData={LIVE}>
      <HektarThreeSpotLamp at={POS_LEFT_LOUNGE} turn={1.08} />
      <CinemaTripodLamp at={POS_RIGHT_SET} turn={-1.25} />
    </group>
  );
}

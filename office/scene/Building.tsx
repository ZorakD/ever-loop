import { useFrame } from "@react-three/fiber";
import { useRef, type ReactNode } from "react";
import type { Group } from "three";
import type { FloorInfo } from "../server/types.ts";
import type { DesignId, StyleId } from "../world/designs.ts";
import { LEVEL } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import type { Lamp } from "./building/design.ts";
import { LOOKS } from "./building/index.ts";
import { mood } from "./building/materials.ts";
import { OnRoof, PasserStyle } from "./building/Passer.tsx";
import { SLAB, X, Z } from "./building/shapes.tsx";
import type { Vec } from "./kit.tsx";
import { PEOPLE } from "./people/index.ts";

/**
 * El edificio completo visto desde afuera, con su calle, aceras, árboles y transeúntes.
 * El piso abierto está a altura 0; los de abajo quedan debajo y los de arriba + techo se levantan como tapa.
 */

const UNDER = 0.2 + SLAB;
const AWAY = 26;

export const groundOf = (stage: Stage): number => -stage.level * LEVEL - UNDER;
export const heightOf = (stage: Stage, design: DesignId): number => Math.max(1, stage.storeys.length) * LEVEL + LOOKS[design].high;

const WINDOWS: readonly Lamp[] = [
  { at: [0, 2.8, Z + 3.4], strength: 14, reach: 11 },
  { at: [X + 3.2, 2.8, -0.5], strength: 11, reach: 10 },
];

export const lampsOf = (stage: Stage, design: DesignId, powerOut = false): readonly Lamp[] =>
  !powerOut && stage.storeys[0]?.atWork.length ? [...LOOKS[design].lamps, ...WINDOWS] : LOOKS[design].lamps;

export interface BuildingProps {
  stage: Stage;
  design: DesignId;
  style: StyleId;
  dark: boolean;
  hovered: string | null;
  powerOut?: boolean;
}

const LEAVE = 0.4;
const OVER_TREES = 2;

export function Building({ stage, design, style, hovered, powerOut = false }: BuildingProps) {
  const { storeys, level } = stage;
  const { Storey, Slab, Door, Roof, Plot, Trees } = LOOKS[design];
  const house = useRef<Group>(null!);
  const storeyGroups = useRef<Array<Group | null>>([]);
  const roofGroup = useRef<Group | null>(null);
  const trees = useRef<Group | null>(null);
  const drawers = useRef(new Map<string, Group>());
  const prewarm = useRef(0);
  const top = Math.max(1, storeys.length) * LEVEL;

  useFrame((_, delta) => {
    house.current.position.y = groundOf(stage);
    const k = stage.lid;
    // Render 2 hidden startup frames behind the opaque EverLoop curtain (within camera frustum) so WebGL pre-compiles all shaders & textures once.
    const warm = stage.shut && prewarm.current++ < 2;
    const lift = warm ? 0 : k * k * (0.35 + 0.65 * k) * AWAY;
    storeys.forEach((_, i) => {
      const g = storeyGroups.current[i];
      if (!g) return;
      const above = i >= level;
      g.position.y = i * LEVEL + (above ? lift : 0);
      g.visible = warm || !above || k < 1;
    });
    if (roofGroup.current) {
      roofGroup.current.position.y = top + lift;
      roofGroup.current.visible = warm || k < 1;
    }
    if (trees.current) {
      const grown = stage.level < OVER_TREES ? 1 - k : 1;
      trees.current.visible = warm || grown > 0;
      trees.current.scale.y = warm ? 1 : Math.max(grown, 0.001);
    }
    // Rooftop walkers only appear in building view (prewarmed at 1% behind startup curtain so their transparent shader compiles upfront).
    const seen = warm ? 0.01 : stage.outside && k < 0.6 ? 1 : 0;
    mood.people.value = warm ? 0.01 : mood.people.value + Math.max(-delta / LEAVE, Math.min(delta / LEAVE, seen - mood.people.value));
    const ease = Math.min(1, delta * 9);
    for (const [id, g] of drawers.current) {
      g.position.z += ((id === hovered && stage.outside ? 0.7 : 0) - g.position.z) * ease;
    }
  });

  return (
    <PasserStyle value={PEOPLE[style]}>
      <group ref={house} key={design}>
        <Plot />
        <group position-y={level * LEVEL}>
          <Slab />
        </group>
        <group ref={trees}>
          <Trees />
        </group>
        {storeys.map((f: FloorInfo, i: number): ReactNode => (
          <group
            key={f.id}
            ref={(g) => {
              storeyGroups.current[i] = g;
            }}
            position-y={i * LEVEL}
          >
            <group ref={(g) => void (g ? drawers.current.set(f.id, g) : drawers.current.delete(f.id))}>
              <Storey i={i} lit={!powerOut && f.atWork.length > 0} />
              {i === 0 && <Door />}
            </group>
          </group>
        ))}
        <group ref={roofGroup} position-y={top}>
          <OnRoof value={true}>
            <Roof n={Math.max(1, storeys.length)} />
          </OnRoof>
        </group>
      </group>
    </PasserStyle>
  );
}

/** Dónde se muestra la etiqueta de cada piso al ver el edificio completo. */
export const beside = (stage: Stage, i: number): Vec => [X + 0.9, groundOf(stage) + (i + 0.5) * LEVEL, -Z - 0.6];

import { useCallback, useEffect, useRef, useState, type AnimationEvent, type CSSProperties } from "react";
import type { Role } from "../server/types.ts";
import { portraitOf } from "../scene/portrait.ts";
import { ROLE_COLORS } from "../world/look.ts";
import type { Seen } from "../world/stage.ts";
import { clock } from "./bits.tsx";
import { personNameEs } from "./es.ts";
import { Shutter } from "./Shutter.tsx";

/** Frases en las tarjetas al abrir la oficina. */
const REMARKS: Record<Role, string[]> = {
  manager: ["¿Y la fecha de grabación qué?", "Trajo el calendario en la mano.", "Un video al mes hoy, uno semanal pronto.", "Listo para empujar ese pipeline."],
  researcher: ["Verificó 12 fuentes antes del tinto.", "Ese dato era mito. Ya traje el real.", "Llegó temprano. Con links verificados.", "Trajo tres fuentes primarias bajo el brazo."],
  developer: ["En mi máquina sí compila.", "Durmió cero horas. Off by one.", "Llegó por el back-end.", "Listo para el build."],
  designer: ["Trae 3 ganchos y un plot twist.", "Ya tiene listos los tres caminos.", "Pensando el thumbnail desde el desayuno.", "Cortó 40 palabras de relleno al entrar."],
  tester: ["Eso sonaba a IA. Lo devolvió.", "Revisó el thumbnail en un celular.", "Criterio crítico al 100%, cero humo.", "Aprobó el ritmo, pidió mejor cierre."],
};

/** More would not fit next to each other. */
const CARDS = 7;
/** How long the last remark can be read. */
const PAUSE_MS = 1_600;

interface Props {
  /** Null while nobody knows yet who works here. */
  people: Seen[] | null;
  timeZone: string | undefined;
  /** Whether the room behind it is drawn. */
  drawn: boolean;
  still: boolean;
  problem: string | null;
  /** The door goes up. */
  onOpen(): void;
  /** It is out of sight. */
  onDone(): void;
}

/** The office opens: everyone's time card is stamped, and the shutter goes up. A click or a key skips it. */
export function ClockIn({ people, timeZone, drawn, still, problem, onOpen, onDone }: Props) {
  const [luck] = useState(() => Math.floor(Math.random() * 1000));
  const [now] = useState(() => Date.now());
  const [up, setUp] = useState(false);
  const [late, setLate] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const known = people !== null;
  const cards = people?.slice(0, CARDS) ?? [];
  const stamping = known && (drawn || late);

  const lift = useCallback(() => {
    setUp(true);
    onOpen();
  }, [onOpen]);

  // Without 3D graphics nothing is ever drawn. The office opens all the same.
  useEffect(() => {
    if (!known) return;
    const t = setTimeout(() => setLate(true), 4_000);
    return () => clearTimeout(t);
  }, [known]);

  // The last stamp opens the door, see below. This is for when there is none, or the browser leaves out animations.
  useEffect(() => {
    if (!stamping || up) return;
    if (still) {
      onOpen();
      onDone();
      return;
    }
    const t = setTimeout(lift, skipped ? 0 : cards.length ? 8_000 : PAUSE_MS);
    return () => clearTimeout(t);
  }, [stamping, up, still, skipped, cards.length === 0]);
  useEffect(() => {
    if (!up) return;
    const t = setTimeout(onDone, 2_500);
    return () => clearTimeout(t);
  }, [up, onDone]);

  // Skipped before the room is drawn, the door still waits for that: there would be nothing to see.
  useEffect(() => {
    const skip = () => setSkipped(true);
    addEventListener("keydown", skip);
    addEventListener("pointerdown", skip);
    return () => {
      removeEventListener("keydown", skip);
      removeEventListener("pointerdown", skip);
    };
  }, []);

  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(pause.current), []);
  const ended = ({ animationName, target }: AnimationEvent) => {
    if (animationName === "shutter-up") onDone();
    if (animationName === "stamp" && (target as HTMLElement).dataset.last === "true") pause.current = setTimeout(lift, PAUSE_MS);
  };

  const time = timeZone === undefined ? null : clock(now, timeZone);
  const [hours, minutes] = time?.match(/\d+/g)?.map(Number) ?? [];
  const seen = new Map<Role, number>();
  return (
    <Shutter clock={hours === undefined ? null : { hours, minutes: minutes! }} stamps={stamping ? cards.length : 0} up={up} onAnimationEnd={ended}>
      {problem ? (
        <p className="shut" role="alert">
          {problem}
        </p>
      ) : (
        <ul className="time-cards" aria-hidden>
          {cards.map(({ name, role }, i) => {
            const nth = seen.get(role) ?? 0;
            seen.set(role, nth + 1);
            return (
              <li key={name} style={{ "--i": i, "--role": ROLE_COLORS[role], "--tilt": `${((luck * (i + 3)) % 7) - 3}deg` } as CSSProperties}>
                <Photo name={name} role={role} />
                <b>{personNameEs(name)}</b>
                <q>{REMARKS[role][(luck + nth) % REMARKS[role].length]}</q>
                <time data-last={i === cards.length - 1}>
                  <small>Entrada</small> {time}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </Shutter>
  );
}

function Photo({ name, role }: { name: string; role: Role }) {
  const show = useCallback(
    (el: HTMLCanvasElement | null) => {
      const picture = el && portraitOf("clankers", name, { role }, "works");
      if (picture) el.getContext("2d")!.drawImage(picture, 0, 0);
    },
    [name, role],
  );
  return <canvas width={160} height={160} ref={show} />;
}

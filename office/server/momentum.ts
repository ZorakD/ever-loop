import type { ContentStage, ContentStatus, Role, StudioBoard, StudioItem } from "./types.ts";

export interface MomentumCue {
  role: Role;
  text: string;
  advance: boolean;
}

const STAGE_RANK: Record<ContentStage, number> = {
  idea: 0,
  premise: 1,
  script: 2,
  rundown: 3,
  edit: 4,
  published: 5,
};

const STATUS_RANK: Record<ContentStatus, number> = {
  discarded: -1,
  seed: 0,
  pipeline: 1,
  filmed: 2,
  published: 3,
};

let minorStepCounter = 0;
let variantCounter = 0;
let lastMinorCueAt = 0;
let sessionStartCounter = 0;
let pendingCue: MomentumCue | null = null;

const MINOR_COOLDOWN_MS = 45_000;
const MINOR_EVERY_N = 3;

export function setPendingMomentum(cue: MomentumCue | null): void {
  pendingCue = cue;
}

export function consumePendingMomentum(): MomentumCue | null {
  const out = pendingCue;
  pendingCue = null;
  return out;
}

export function resetMomentumStateForTests(): void {
  minorStepCounter = 0;
  variantCounter = 0;
  lastMinorCueAt = 0;
  sessionStartCounter = 0;
  pendingCue = null;
}

function boardEvidence(board: StudioBoard) {
  let published = 0;
  let filmed = 0;
  let active = 0;
  let withContext = 0;
  let scheduled = 0;
  for (const item of board.items) {
    if (item.status === "discarded") continue;
    if (item.status === "published" || item.stage === "published") published++;
    if (item.status === "filmed") filmed++;
    if (item.status === "pipeline" || item.status === "filmed") active++;
    const cleanNote = item.note.trim();
    if (cleanNote.length >= 36 && !/^capturada desde el celular$/i.test(cleanNote)) withContext++;
    if (item.dates.script || item.dates.shoot || item.dates.edit || item.dates.publish) scheduled++;
  }
  return { published, filmed, active, withContext, scheduled };
}

function pick<T>(variants: readonly T[]): T {
  const idx = variantCounter++ % variants.length;
  return variants[idx]!;
}

function allowMinorCue(now = Date.now()): boolean {
  minorStepCounter++;
  if (minorStepCounter % MINOR_EVERY_N !== 1) return false;
  if (lastMinorCueAt > 0 && now - lastMinorCueAt < MINOR_COOLDOWN_MS) return false;
  lastMinorCueAt = now;
  return true;
}

export function evaluateIdeaUpdateMomentum(
  board: StudioBoard,
  prev: StudioItem,
  next: StudioItem,
  opts: { addedContext: boolean; addedDate: boolean; now?: number },
): MomentumCue | null {
  const ev = boardEvidence(board);

  // 1. Hitos mayores (siempre refuerzan con evidencia concreta + sonido de avance)
  const becamePublished =
    (next.status === "published" && prev.status !== "published") ||
    (next.stage === "published" && prev.stage !== "published");
  if (becamePublished) {
    const total = Math.max(1, ev.published);
    return {
      role: "manager",
      advance: true,
      text: pick([
        `Ya llevas ${total} ${total === 1 ? "pieza publicada" : "piezas publicadas"}. La evidencia mata la duda: tu criterio ya existe afuera, no solo en papel.`,
        `Pieza publicada (${total} en historial). Publicar con voz honesta construye más oficio real que seguir puliendo en silencio.`,
      ]),
    };
  }

  const becameFilmed = next.status === "filmed" && STATUS_RANK[next.status] > STATUS_RANK[prev.status];
  if (becameFilmed) {
    const total = Math.max(1, ev.filmed);
    return {
      role: "tester",
      advance: true,
      text: pick([
        `Material grabado (${total} ${total === 1 ? "pieza con cámara lista" : "piezas con cámara lista"}). Ya cruzaste la barrera física; confía en tu corte al editar.`,
        `Grabación en mano. Cuando el argumento tiene sustancia no hace falta dudar: monta el corte con seguridad total.`,
      ]),
    };
  }

  if (STAGE_RANK[next.stage] > STAGE_RANK[prev.stage]) {
    switch (next.stage) {
      case "premise":
        return {
          role: "manager",
          advance: true,
          text: pick([
            `Premisa en marcha (${ev.active} ${ev.active === 1 ? "misión activa" : "misiones activas"}). Elige el camino que más te convenza a ti y defiéndelo sin titubear.`,
            `Ya pasaste de idea suelta a estructura (${ev.active} en foco). Tu mirada curiosa sostiene el tema: créetela desde el arranque.`,
          ]),
        };
      case "script":
        return {
          role: "designer",
          advance: true,
          text: pick([
            `Entraste a guion. Dilo frente al lente sin pedir permiso ni suavizar tu criterio: esa honestidad directa es tu sello.`,
            `Guion activo. No hace falta impostar nada cuando investigas de verdad; léelo con certeza completa.`,
          ]),
        };
      case "rundown":
        return {
          role: "tester",
          advance: true,
          text: pick([
            `Escaleta lista para cámara. Dominas el oficio audiovisual a diario; graba tu propio canal con esa misma autoridad.`,
            `De texto a plan de rodaje. Ya tienes el qué y el cómo: prende la Sony y el PodMic sabiendo que la pieza funciona.`,
          ]),
        };
      case "edit":
        return {
          role: "tester",
          advance: true,
          text: pick([
            `Ya estás en edición. Regla de buen amigo: cuando el ritmo camine y suene a ti, ciérralo y publícalo sin sobrepensar.`,
            `Recta final en Premiere. Tu primer instinto de montaje suele tener razón; confía en ese criterio y cierra la pieza.`,
          ]),
        };
      default:
        break;
    }
  }

  // 2. Pasos intermedios de construcción (esporádicos y con enfriamiento para nunca saturar)
  const promotedToActive =
    prev.status === "seed" && (next.status === "pipeline" || next.status === "filmed");

  if (opts.addedContext && allowMinorCue(opts.now)) {
    return {
      role: "researcher",
      advance: false,
      text: pick([
        `Ya sumas ${ev.withContext} ideas con contexto propio. Esa observación de primera mano es respaldo real, no humo.`,
        `Contexto sólido guardado (${ev.withContext} ideas nutridas). Tener vivencia y criterio propio te da derecho a contarlo con seguridad.`,
      ]),
    };
  }

  if (opts.addedDate && allowMinorCue(opts.now)) {
    return {
      role: "manager",
      advance: false,
      text: pick([
        `Fecha fijada en calendario (${ev.scheduled} ${ev.scheduled === 1 ? "pieza agendada" : "piezas agendadas"}). Poner día concreto convierte la intención en ejecución real.`,
        `Agenda actualizada (${ev.scheduled} en calendario). Trátala como rodaje firme: lo que estás armando merece ese espacio.`,
      ]),
    };
  }

  if (promotedToActive && allowMinorCue(opts.now)) {
    return {
      role: "manager",
      advance: false,
      text: pick([
        `Nueva misión en foco (${ev.active} ${ev.active === 1 ? "activa" : "activas"}). Confiar en tu criterio antes de ver el resultado final es parte del oficio.`,
        `Pieza activada (${ev.active} en foco). Tienes respaldo y curiosidad real detrás; llévala adelante sin dudar de la premisa.`,
      ]),
    };
  }

  return null;
}

export function evaluatePromotionMomentum(board: StudioBoard, now?: number): MomentumCue | null {
  if (!allowMinorCue(now)) return null;
  const ev = boardEvidence(board);
  return {
    role: "manager",
    advance: false,
    text: pick([
      `Misión en foco (${ev.active} ${ev.active === 1 ? "activa" : "activas"}). Tienes respaldo y curiosidad real detrás; llévala adelante con convicción.`,
      `Prioridad clara en tablero (${ev.active} en foco). Avanzar una pieza real pesa más que tener treinta esperando el momento ideal.`,
    ]),
  };
}

export function evaluateSessionStartMomentum(board: StudioBoard): MomentumCue | null {
  sessionStartCounter++;
  if (sessionStartCounter % 2 !== 1) return null;
  const ev = boardEvidence(board);
  return {
    role: "manager",
    advance: false,
    text: pick([
      `Jornada en marcha (${ev.withContext} ideas con observación propia en tu banco). Hay sustancia real detrás: confía en lo que estás construyendo.`,
      `Equipo trabajando sobre tu criterio (${ev.active} ${ev.active === 1 ? "misión en foco" : "misiones en foco"}). Defiende tu ángulo con seguridad completa.`,
    ]),
  };
}

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import { listTopics, loadProject } from "../../src/config/load.ts";
import { DIRECTION_PATH } from "../../src/memory/layout.ts";
import { projectDir, type Paths } from "../../src/paths.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, addDirection } from "../../src/topics.ts";
import type { Office } from "./office.ts";
import { floorShortLabel, visibleContentChannels } from "./floors.ts";
import { scheduleGCalPush } from "./gcal.ts";
import { buildMobileConnectParams } from "./remoteAuth.ts";
import type { ActiveQuest, CadenceGoal, ContentDates, ContentStage, ContentStatus, CurationProposal, DeliverableKind, IdeaDeliverable, PillarId, PillarState, QuestLogEntry, QuestPriority, QuestTier, StudioBoard, StudioItem, StudioSuggestion } from "./types.ts";
import { scheduleVaultBackup } from "./vault.ts";

/**
 * Local-first editorial board (shared cross-channel idea bank, pipeline, 4
 * milestone dates, cadence goal). Content topics (`mode: "content"`) share one
 * unified idea bank in `topics/shared-ideas.json`, while each channel keeps its
 * own cadence goal and synced `/state/pipeline.md` + `/ideas/banco.md`.
 */

export const STAGES = ["idea", "premise", "script", "rundown", "edit", "published"] as const satisfies readonly ContentStage[];
export const STATUSES = ["seed", "pipeline", "filmed", "published", "discarded"] as const satisfies readonly ContentStatus[];
export const PRIORITIES = ["main", "secondary"] as const satisfies readonly QuestPriority[];
export const PILLAR_IDS = ["curiosity", "tension", "zoom", "pace", "unexpected", "personal", "takeaway", "vocabulary"] as const satisfies readonly PillarId[];
export const PILLAR_STATES = ["pending", "yes", "skip"] as const satisfies readonly PillarState[];

function cleanPillars(raw: unknown): Partial<Record<PillarId, PillarState>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<Record<PillarId, PillarState>> = {};
  for (const id of PILLAR_IDS) {
    const val = (raw as Record<string, unknown>)[id];
    if (val === "yes" || val === "skip" || val === "pending") out[id] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

const STAGE_LABEL: Record<ContentStage, string> = {
  idea: "Idea",
  premise: "Premisa (3 caminos)",
  script: "Guion",
  rundown: "Escaleta",
  edit: "Edición",
  published: "Publicado",
};

const STATUS_TAG: Record<ContentStatus, string> = {
  seed: "semilla",
  pipeline: "en pipeline",
  filmed: "material grabado",
  published: "publicado",
  discarded: "descartada",
};

const CHANNEL_LABELS: Record<string, string> = {
  "oiga-esto": "Oiga esto",
  "zorak-d": "ZorakD",
};

const DEFAULT_CADENCE: CadenceGoal = {
  current: "1 video al mes",
  target: "1 video a la semana",
  horizon: "En 4 meses",
  notes: "Arrancar con ritmo realista e ir acelerando progresivamente con seguimiento del Showrunner.",
};

const AUTO_RULES: Array<{ category: string; pattern: RegExp }> = [
  {
    category: "Viajes y crónicas",
    pattern: /\b(viaje|viajar|aeropuerto|escala|vuelo|tren|hotel|ruta|turismo|cr[oó]nica|frontera|equipaje|pasaporte|esim|roaming)\b/i,
  },
  {
    category: "Gaming y cultura pop",
    pattern: /\b(juego|videojuego|consola|gameplay|retro|nintendo|switch|ps5|playstation|xbox|anime|indie|pel[ií]cula|serie|corto|cine|gamer)\b/i,
  },
  {
    category: "Tecnología",
    pattern: /\b(smartphone|iphone|android|celular|celulares|tel[eé]fono|c[aá]mara|ia|inteligencia artificial|pc|computador|software|app|hardware|crt|televisor|usb|robot|el[eé]ctric\w*|bater[ií]a|qr|biom[eé]tric\w*|wifi|gadget|pantalla|micr[oó]fono|edici[oó]n|tecnolog\w*)\b/i,
  },
  {
    category: "Psicología y curiosidades",
    pattern: /\b(efecto|sesgo|psicolog\w*|mente|mental|dolor|amor|sue[ñn]o|humanidad|cerebro|memoria|h[aá]bito|por qu[eé]|paradoja|fen[oó]meno|curiosidad|sociolog\w*|privacidad|utop[ií]a|aburrir\w*|cronotipo\w*)\b/i,
  },
  {
    category: "Ciudad y vida urbana",
    pattern: /\b(calle|ciudad|metro|tr[aá]fico|bus|transporte|transe[uú]nte|barrio|seguridad|supermercado|urbano|urbana)\b/i,
  },
  {
    category: "Stand-up / Cotidiano",
    pattern: /\b(mam[aá]|pap[aá]|casa|limpieza|cocina|gato|perro|mascota|chisme|pareja|cita|amiga|amigo|stand[- ]?up|familia|hermana|hermano|caf[eé]|fila|cotidiano)\b/i,
  },
  {
    category: "Ficción y narrativa",
    pattern: /\b(narrador|alien|teletransport\w*|universo|paralelo|viaja en el tiempo|estaci[oó]n espacial|ficci[oó]n|personaje|protagonista|cuento|relato)\b/i,
  },
];

/** Categoriza automáticamente una idea a partir de su título y nota si el usuario no eligió categoría. */
export function autoCategorize(title: string, note = "", requested = ""): string {
  const clean = requested.trim();
  if (clean && !/^(auto|autom[aá]tica|sin categor[ií]a)$/i.test(clean)) return clean;
  const hay = `${title} ${note}`.trim();
  for (const rule of AUTO_RULES) {
    if (rule.pattern.test(hay)) return rule.category;
  }
  return "Por clasificar";
}

function boardFile(paths: Paths, topic: string): string {
  return join(projectDir(paths, topic), "studio.json");
}

function sharedIdeasFile(paths: Paths): string {
  return join(paths.topics, "shared-ideas.json");
}

function contentTopics(paths: Paths): string[] {
  const out: string[] = [];
  for (const name of listTopics(paths)) {
    try {
      if (loadProject(paths, name).config.mode === "content") out.push(name);
    } catch {
      // Ignore malformed topic while listing.
    }
  }
  return out;
}

function isSharedContentTopic(paths: Paths, topic: string): boolean {
  try {
    return loadProject(paths, topic).config.mode === "content";
  } catch {
    return false;
  }
}

function channelLabel(id: string): string {
  return CHANNEL_LABELS[id] ?? id;
}

function readSharedStore(paths: Paths): {
  items: StudioItem[];
  handledCuration?: string;
  autoNudge?: boolean;
  suggestions: StudioSuggestion[];
  dismissedSuggestions: string[];
} {
  const file = sharedIdeasFile(paths);
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      items?: StudioItem[];
      handledCuration?: string;
      autoNudge?: boolean;
      suggestions?: StudioSuggestion[];
      dismissedSuggestions?: string[];
    };
    return {
      items: Array.isArray(raw.items) ? raw.items : [],
      handledCuration: raw.handledCuration,
      autoNudge: raw.autoNudge ?? true,
      suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : [],
      dismissedSuggestions: Array.isArray(raw.dismissedSuggestions) ? raw.dismissedSuggestions.filter((x): x is string => typeof x === "string") : [],
    };
  }
  return { items: ensureSharedItems(paths), autoNudge: true, suggestions: [], dismissedSuggestions: [] };
}

function readHandledCuration(paths: Paths, topic: string): string | undefined {
  if (isSharedContentTopic(paths, topic)) return readSharedStore(paths).handledCuration;
  const file = boardFile(paths, topic);
  if (!existsSync(file)) return undefined;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as { handledCuration?: string }).handledCuration;
  } catch {
    return undefined;
  }
}

function writeHandledCuration(paths: Paths, topic: string, fingerprint: string): void {
  if (isSharedContentTopic(paths, topic)) {
    const store = readSharedStore(paths);
    writeAtomic(sharedIdeasFile(paths), JSON.stringify({ ...store, handledCuration: fingerprint }, null, 2) + "\n");
    return;
  }
  const file = boardFile(paths, topic);
  const prev = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : readLocalBoard(paths, topic);
  writeAtomic(file, JSON.stringify({ ...prev, handledCuration: fingerprint }, null, 2) + "\n");
}
function readLocalBoard(paths: Paths, topic: string): StudioBoard {
  const file = boardFile(paths, topic);
  if (!existsSync(file)) return { topic, cadence: { ...DEFAULT_CADENCE }, items: [], autoNudge: true, suggestions: [], dismissedSuggestions: [] };
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<StudioBoard>;
  return {
    topic,
    cadence: { ...DEFAULT_CADENCE, ...(raw.cadence ?? {}) },
    items: Array.isArray(raw.items) ? raw.items : [],
    autoNudge: raw.autoNudge ?? true,
    suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : [],
    dismissedSuggestions: Array.isArray(raw.dismissedSuggestions) ? raw.dismissedSuggestions.filter((x): x is string => typeof x === "string") : [],
  };
}

function ensureSharedItems(paths: Paths): StudioItem[] {
  const file = sharedIdeasFile(paths);
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { items?: StudioItem[] };
    return Array.isArray(raw.items) ? raw.items : [];
  }
  // Primera migración: fusiona todas las ideas de todos los canales de contenido sin duplicados.
  const merged: StudioItem[] = [];
  const byTitle = new Map<string, StudioItem>();
  for (const t of contentTopics(paths)) {
    const local = readLocalBoard(paths, t);
    for (const item of local.items) {
      const key = item.title.trim().toLowerCase();
      const existing = byTitle.get(key);
      if (existing) {
        const ch = new Set(existing.channels ?? []);
        ch.add(t);
        existing.channels = [...ch];
        if (!existing.note && item.note) existing.note = item.note;
        continue;
      }
      const next: StudioItem = {
        ...item,
        id: slugId(item.title, merged),
        group: autoCategorize(item.title, item.note, item.group),
        channels: Array.isArray(item.channels) ? item.channels : [t],
      };
      merged.push(next);
      byTitle.set(key, next);
    }
  }
  if (merged.length) writeAtomic(file, JSON.stringify({ items: merged }, null, 2) + "\n");
  return merged;
}

export function readStudio(paths: Paths, topic: string): StudioBoard {
  const local = readLocalBoard(paths, topic);
  if (!isSharedContentTopic(paths, topic)) return local;
  const channels = visibleContentChannels(paths);
  const sharedStore = readSharedStore(paths);
  return {
    topic,
    cadence: local.cadence,
    items: sharedStore.items,
    shared: true,
    availableChannels: channels,
    autoNudge: sharedStore.autoNudge ?? true,
    suggestions: sharedStore.suggestions,
    dismissedSuggestions: sharedStore.dismissedSuggestions,
  };
}

/** Convierte una sugerencia de la casilla separada en una idea real dentro del banco del creador. */
export function acceptBoardSuggestion(
  board: StudioBoard,
  suggestionId: string,
  opts: { toPipeline?: boolean; channels?: string[] } = {},
): StudioItem {
  const list = board.suggestions ?? [];
  const idx = list.findIndex((s) => s.id === suggestionId);
  if (idx < 0) throw new Error("esa sugerencia ya no está en la casilla");
  const sug = list[idx]!;
  board.suggestions = list.filter((s) => s.id !== suggestionId);

  const noteLines = [
    sug.spark ? `💡 ${sug.spark}` : "",
    sug.question ? `❓ ${sug.question}` : "",
    sug.inspiredBy ? `🔗 Conexión: ${sug.inspiredBy}` : "",
  ].filter(Boolean);
  const maxTs = board.items.reduce((m, i) => Math.max(m, i.touchedAt ?? 0), 0);
  const channels = opts.channels ?? sug.channels ?? [];

  const created: StudioItem = {
    id: slugId(sug.title, board.items),
    title: sug.title,
    note: noteLines.join("\n").slice(0, 2000),
    group: autoCategorize(sug.title, sug.spark, sug.group),
    ...(board.shared ? { channels } : {}),
    ...(sug.question ? { questions: [sug.question] } : {}),
    status: opts.toPipeline ? "pipeline" : "seed",
    stage: "idea",
    ...(opts.toPipeline ? { priority: "secondary" as const } : {}),
    nudged: true,
    dates: {},
    updatedAt: new Date().toISOString().slice(0, 10),
    touchedAt: Math.max(Date.now(), maxTs + 1),
  };
  board.items.unshift(created);
  return created;
}

/** Descarta una o todas las sugerencias y guarda sus títulos para no volver a repetirlas. */
export function dismissBoardSuggestion(board: StudioBoard, opts: { id?: string; clearAll?: boolean }): number {
  const list = board.suggestions ?? [];
  if (!list.length) return 0;
  const dismissed = [...(board.dismissedSuggestions ?? [])];
  const remember = (title: string) => {
    const clean = title.trim();
    if (clean && !dismissed.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      dismissed.push(clean);
    }
  };

  let removed = 0;
  if (opts.clearAll) {
    for (const s of list) remember(s.title);
    removed = list.length;
    board.suggestions = [];
  } else if (opts.id) {
    const target = list.find((s) => s.id === opts.id);
    if (!target) return 0;
    remember(target.title);
    board.suggestions = list.filter((s) => s.id !== opts.id);
    removed = 1;
  }
  board.dismissedSuggestions = dismissed.slice(-80);
  return removed;
}

export function setAutoNudgePref(paths: Paths, topic: string, enabled: boolean): void {
  if (isSharedContentTopic(paths, topic)) {
    const store = readSharedStore(paths);
    writeAtomic(sharedIdeasFile(paths), JSON.stringify({ ...store, autoNudge: enabled }, null, 2) + "\n");
    return;
  }
  const file = boardFile(paths, topic);
  const prev = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : readLocalBoard(paths, topic);
  writeAtomic(file, JSON.stringify({ ...prev, autoNudge: enabled }, null, 2) + "\n");
}

/** True para cualquier idea en etapa inicial que aún no haya recibido su empujón rápido (💡 ángulo + ❓ pregunta). */
export function needsIdeaNudge(item: StudioItem): boolean {
  if (item.status === "discarded" || item.status === "published") return false;
  if (item.stage !== "idea") return false;
  if (item.nudged) return false;
  const n = (item.note ?? "").trim();
  if (n.includes("💡")) return false;
  return true;
}

/** Resuelve la prioridad efectiva ("main" dorada vs "secondary" azul) respetando siempre la elección del creador. */
export function resolveItemPriority(item: StudioItem, boardItems: readonly StudioItem[]): QuestPriority {
  if (item.priority === "main" || item.priority === "secondary") return item.priority;
  const anyExplicitMain = boardItems.some(
    (i) => (i.status === "pipeline" || i.status === "filmed") && i.priority === "main",
  );
  if (anyExplicitMain) return "secondary";
  // Compatibilidad con tableros sin `priority` explícito: la primera activa en `pipeline` es main y las demás secondary
  const firstActive = boardItems.find((i) => i.status === "pipeline") ?? boardItems.find((i) => i.status === "filmed");
  return firstActive?.id === item.id ? "main" : "secondary";
}

/**
 * Reordena un post-it a la posición exacta (antes de `beforeId`, o al final de la
 * columna destino) conservando o actualizando su prioridad (`main` / `secondary`)
 * sin alterar las prioridades ni saltar por encima de otras columnas por accidente.
 */
export function reorderBoardItem(
  board: StudioBoard,
  id: string,
  targetStatus: ContentStatus,
  beforeId?: string | null,
  targetPriority?: QuestPriority,
  unifiedActive = false,
): StudioItem {
  const idx = board.items.findIndex((i) => i.id === id);
  if (idx < 0) throw new Error("esa idea ya no está en el tablero");
  const prev = board.items[idx]!;
  const prevIsActive = prev.status === "pipeline" || prev.status === "filmed";
  const prevPriority = resolveItemPriority(prev, board.items);

  // En modo `unifiedActive` (reordenando directo en el Rastreador de Misiones de la derecha),
  // cada misión conserva intacto tanto su `status` (`pipeline`/`filmed`) como su color (`main`/`secondary`).
  const effectiveStatus: ContentStatus = unifiedActive
    ? (prevIsActive ? prev.status : "pipeline")
    : targetPriority && prev.status === "filmed" && targetStatus === "pipeline"
      ? "filmed"
      : targetStatus;

  const nextPriority: QuestPriority | undefined =
    effectiveStatus === "pipeline" || effectiveStatus === "filmed"
      ? (unifiedActive ? prevPriority : (targetPriority ?? prevPriority))
      : prev.priority;

  const inTargetCol = (it: StudioItem): boolean => {
    if (unifiedActive && (effectiveStatus === "pipeline" || effectiveStatus === "filmed")) {
      return it.status === "pipeline" || it.status === "filmed";
    }
    if (targetPriority !== undefined && (effectiveStatus === "pipeline" || effectiveStatus === "filmed")) {
      return (it.status === "pipeline" || it.status === "filmed") && resolveItemPriority(it, board.items) === targetPriority;
    }
    return it.status === effectiveStatus;
  };

  const sameColumn = unifiedActive
    ? prevIsActive
    : targetPriority !== undefined
      ? prevIsActive && prevPriority === targetPriority
      : prev.status === effectiveStatus;

  // Orden visual actual de los demás ítems en esa columna/lista (`touchedAt` descendente)
  const otherColVisual = board.items
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => item.id !== id && inTargetCol(item))
    .sort((a, b) => (b.item.touchedAt ?? 0) - (a.item.touchedAt ?? 0) || a.i - b.i)
    .map((x) => x.item);

  const existingSlots = otherColVisual.map((it) => it.touchedAt ?? 0);
  if (sameColumn) existingSlots.push(prev.touchedAt ?? 0);

  const moved: StudioItem = {
    ...prev,
    status: effectiveStatus,
    ...(nextPriority ? { priority: nextPriority } : {}),
    ...(effectiveStatus === "discarded" && !prev.discardReason ? { discardReason: "Descartada en el Muro de Post-its" } : {}),
    updatedAt: new Date().toISOString().slice(0, 10),
  };

  const orderedCol = [...otherColVisual];
  if (beforeId && beforeId !== id) {
    const bIdx = orderedCol.findIndex((it) => it.id === beforeId);
    if (bIdx >= 0) orderedCol.splice(bIdx, 0, moved);
    else orderedCol.push(moved);
  } else {
    orderedCol.push(moved);
  }

  if (!sameColumn) {
    const maxBoardTs = board.items.reduce((m, it) => Math.max(m, it.touchedAt ?? 0), 0);
    const minColTs = existingSlots.length ? Math.min(...existingSlots) : Date.now();
    const landedIdx = orderedCol.findIndex((it) => it.id === moved.id);
    if (landedIdx <= 0) {
      existingSlots.push(Math.max(Date.now(), maxBoardTs + 10));
    } else if (landedIdx >= orderedCol.length - 1) {
      existingSlots.push(Math.max(1, minColTs - 10));
    } else {
      const aboveTs = [...existingSlots].sort((a, b) => b - a)[landedIdx - 1] ?? Date.now();
      existingSlots.push(aboveTs - 1);
    }
  }

  const sortedDesc = [...existingSlots].sort((a, b) => b - a);
  let ceiling = sortedDesc[0] || Date.now();
  for (let i = 0; i < orderedCol.length; i++) {
    const candidate = sortedDesc[i] ?? ceiling - 10;
    const assigned = i === 0 ? Math.max(candidate, 100) : Math.min(candidate, ceiling - 1);
    orderedCol[i]!.touchedAt = assigned;
    ceiling = assigned;
  }

  // Reconstruye `board.items` preservando el orden exacto `orderedCol` para todos los miembros de esa columna
  const colSet = new Set(orderedCol.map((it) => it.id));
  const rest = board.items.filter((it) => it.id !== id && !colSet.has(it.id));
  const firstColPos = board.items.findIndex((it) => colSet.has(it.id) || it.id === id);
  if (firstColPos < 0) {
    board.items = [...orderedCol, ...rest];
  } else {
    // Inserta el bloque ordenado de la columna manteniendo el resto de ítems intactos
    const beforeBlock = board.items.slice(0, firstColPos).filter((it) => it.id !== id && !colSet.has(it.id));
    const afterBlock = board.items.slice(firstColPos).filter((it) => it.id !== id && !colSet.has(it.id));
    board.items = [...beforeBlock, ...orderedCol, ...afterBlock];
  }
  return moved;
}

function writeAtomic(file: string, content: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, file);
}

const cell = (v: string | undefined) => (v?.trim() ? v.trim().replace(/\|/g, "/") : "—");

function channelTag(item: StudioItem): string {
  const ch = item.channels ?? [];
  if (!ch.length) return "Por definir";
  if (ch.length >= 2) return ch.map(channelLabel).join(" + ");
  return channelLabel(ch[0]!);
}

function belongsToChannel(item: StudioItem, topic: string): boolean {
  const ch = item.channels;
  if (!ch || ch.length === 0) return false;
  return ch.includes(topic);
}

export function renderPipelineMarkdown(board: StudioBoard): string {
  const { cadence, items, shared } = board;
  const scoped = shared ? items.filter((i) => belongsToChannel(i, board.topic)) : items;
  const unassignedActive = shared ? items.filter((i) => (!i.channels || i.channels.length === 0) && (i.status === "pipeline" || i.status === "filmed")) : [];
  const active = scoped.filter((i) => i.status === "pipeline" || i.status === "filmed");
  const published = scoped.filter((i) => i.status === "published");
  const lines = [
    `# Pipeline y Cadencia — ${channelLabel(board.topic)}`,
    "",
    "## Meta de cadencia (accountability del Showrunner)",
    `- **Ritmo actual:** ${cadence.current}`,
    `- **Meta objetivo:** ${cadence.target} (${cadence.horizon})`,
    ...(cadence.notes ? [`- **Notas de ritmo:** ${cadence.notes}`] : []),
    "",
    "Flujo: **Idea → Premisa (3 caminos) → Guion → Escaleta → Edición → Publicado**",
    "",
    "## Piezas activas y con fechas",
    "",
    "| Pieza | Fase | Guion | Grabación | Edición | Publicación | Próximo paso |",
    "|---|---|---|---|---|---|---|",
    ...(active.length
      ? active.map(
          (i) =>
            `| ${cell(i.title)} | ${STAGE_LABEL[i.stage]} | ${cell(i.dates.script)} | ${cell(i.dates.shoot)} | ${cell(i.dates.edit)} | ${cell(i.dates.publish)} | ${cell(i.nextStep || i.note)} |`,
        )
      : ["| _(sin piezas activas todavía)_ | — | — | — | — | — | Elige una idea del banco compartido |"]),
  ];
  if (unassignedActive.length) {
    lines.push("", "## En foco sin canal asignado todavía (evaluar Oiga esto vs. ZorakD)", "", ...unassignedActive.map((i) => `- **${i.title}:** ${i.note || "(sin nota)"}`));
  }
  if (published.length) {
    lines.push("", "## Publicadas recientemente", "", ...published.map((i) => `- **${i.title}**${i.dates.publish ? ` (${i.dates.publish})` : ""}`));
  }
  return lines.join("\n") + "\n";
}

export function renderIdeaBankMarkdown(board: StudioBoard): string {
  const groups = new Map<string, StudioItem[]>();
  for (const item of board.items) {
    if (item.status === "discarded") continue;
    const key = item.group || "Por clasificar";
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const heading = board.shared ? "# Banco de Ideas Compartido (Oiga esto + ZorakD)" : `# Banco de Ideas — ${board.topic}`;
  const lines = [
    heading,
    "",
    "Estados: `[semilla]` · `[en pipeline]` · `[material grabado]` · `[publicado]`",
    ...(board.shared ? ["Canales: `[Oiga esto]` · `[ZorakD]` · `[Oiga esto + ZorakD]` · `[Por definir]` (el Showrunner puede sugerir a qué canal pertenece cada idea o si sirve para ambos con enfoques distintos)."] : []),
  ];
  for (const [group, list] of groups) {
    lines.push("", `## ${group}`);
    for (const item of list) {
      const ch = board.shared ? ` \`[${channelTag(item)}]\`` : "";
      const askTag = item.needsQuestions ? " `[pide preguntas]`" : "";
      lines.push(`- \`[${STATUS_TAG[item.status]}]\`${askTag}${ch} \`(#${item.id})\` **${item.title}:** ${item.note || "(sin nota todavía)"}`);
    }
  }
  return lines.join("\n") + "\n";
}

const remoteMemTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function writeTopicMarkdown(o: Office, topic: string, board: StudioBoard): Promise<void> {
  const dir = projectDir(o.paths, topic);
  mkdirSync(join(dir, "memory-seed", "state"), { recursive: true });
  mkdirSync(join(dir, "memory-seed", "ideas"), { recursive: true });
  const pipelineMd = renderPipelineMarkdown(board);
  const bankMd = renderIdeaBankMarkdown(board);
  writeAtomic(join(dir, "memory-seed", "state", "pipeline.md"), pipelineMd);
  writeAtomic(join(dir, "memory-seed", "ideas", "banco.md"), bankMd);

  if (readState(o.paths, topic).memory_store_id) {
    const pushRemote = async () => {
      try {
        const mem = o.memory(topic);
        await Promise.all([mem.write("/state/pipeline.md", pipelineMd), mem.write("/ideas/banco.md", bankMd)]);
      } catch {
        // Local files stay authoritative even if offline.
      }
    };

    if (process.env.NODE_TEST_CONTEXT) {
      await pushRemote();
    } else {
      // En vivo: guarda en disco local en <2ms y agrupa los envíos remotos a Anthropic en segundo plano para respuesta instantánea
      const key = `${o.paths.root}::${topic}`;
      const existing = remoteMemTimers.get(key);
      if (existing) clearTimeout(existing);
      remoteMemTimers.set(
        key,
        setTimeout(() => {
          remoteMemTimers.delete(key);
          void pushRemote();
        }, 350),
      );
    }
  }
}

export async function saveStudio(o: Office, topic: string, board: StudioBoard, opts: { skipGCal?: boolean } = {}): Promise<void> {
  if (!isSharedContentTopic(o.paths, topic)) {
    const handledCuration = readHandledCuration(o.paths, topic);
    writeAtomic(boardFile(o.paths, topic), JSON.stringify({ ...board, ...(handledCuration ? { handledCuration } : {}) }, null, 2) + "\n");
    await writeTopicMarkdown(o, topic, board);
    scheduleVaultBackup(o.paths);
    if (!opts.skipGCal) scheduleGCalPush(o, topic);
    return;
  }

  // Guarda el banco compartido una vez y mantiene la cadencia propia de cada canal.
  const prevStore = readSharedStore(o.paths);
  writeAtomic(
    sharedIdeasFile(o.paths),
    JSON.stringify(
      {
        items: board.items,
        ...(prevStore.handledCuration ? { handledCuration: prevStore.handledCuration } : {}),
        autoNudge: board.autoNudge ?? prevStore.autoNudge ?? true,
        suggestions: board.suggestions ?? prevStore.suggestions ?? [],
        dismissedSuggestions: board.dismissedSuggestions ?? prevStore.dismissedSuggestions ?? [],
      },
      null,
      2,
    ) + "\n",
  );
  const localOnly: StudioBoard = { topic, cadence: board.cadence, items: [] };
  writeAtomic(boardFile(o.paths, topic), JSON.stringify(localOnly, null, 2) + "\n");

  // Sincroniza /ideas/banco.md y /state/pipeline.md en TODOS los canales de contenido.
  const allChannels = contentTopics(o.paths);
  for (const ch of allChannels) {
    const chLocal = ch === topic ? board.cadence : readLocalBoard(o.paths, ch).cadence;
    await writeTopicMarkdown(o, ch, {
      topic: ch,
      cadence: chLocal,
      items: board.items,
      shared: true,
    });
  }
  scheduleVaultBackup(o.paths);
  if (!opts.skipGCal) scheduleGCalPush(o, topic);
}

export function slugId(title: string, existing: readonly StudioItem[]): string {
  const base =
    title
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 36) || "idea";
  const taken = new Set(existing.map((i) => i.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const next = `${base}-${n}`;
    if (!taken.has(next)) return next;
  }
}

export function cleanDates(dates: ContentDates | undefined): ContentDates {
  const out: ContentDates = {};
  if (!dates) return out;
  for (const key of ["script", "shoot", "edit", "publish"] as const) {
    const v = dates[key]?.trim();
    if (v) out[key] = v;
  }
  return out;
}

export const MOBILE_INBOX_PATH = "inbox-ideas.md";

const MOBILE_INBOX_TEMPLATE = `# Bandeja rápida desde el celular

Escribe una idea por línea debajo de \`## Nuevas ideas\` (opcional: prefija \`[oiga-esto]\`, \`[zorak-d]\` o \`[ambos]\`; si no pones nada entra como "Por definir" y se autocategoriza).
Cuando abras EverLoop Office en tu PC, se importan solas a tu Banco de ideas compartido.

## Nuevas ideas

`;

export interface ParsedInboxIdea {
  topic: string;
  channels: string[];
  title: string;
  note: string;
}

/** Extrae ideas nuevas escritas en inbox-ideas.md bajo `## Nuevas ideas`. */
export function parseMobileInbox(markdown: string, defaultTopic: string, validTopics: readonly string[]): ParsedInboxIdea[] {
  const section = markdown.split(/^##\s+Nuevas ideas\s*$/im)[1];
  if (!section) return [];
  const body = section.split(/^##\s+/m)[0] ?? "";
  const valid = new Set(validTopics);
  const out: ParsedInboxIdea[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!/^[-*]\s+/.test(line)) continue;
    let text = line.replace(/^[-*]\s+(?:\[[ xX]\]\s+)?/, "").trim();
    if (!text) continue;
    let topic = defaultTopic;
    let channels: string[] = [];
    const tag = /^\[([a-z0-9-]+)\]\s*/i.exec(text);
    if (tag) {
      const code = tag[1]!.toLowerCase();
      if (code === "ambos" || code === "both") {
        channels = validTopics.filter((t) => t === "oiga-esto" || t === "zorak-d");
        text = text.slice(tag[0].length).trim();
      } else if (valid.has(code)) {
        topic = code;
        channels = [code];
        text = text.slice(tag[0].length).trim();
      }
    }
    if (!text) continue;
    const [titlePart, ...noteParts] = text.split("::");
    const title = titlePart!.trim().slice(0, 200);
    const note = noteParts.join("::").trim().slice(0, 2000);
    if (title.length >= 2) out.push({ topic, channels, title, note });
  }
  return out;
}

export function mobileInboxUrl(o: Office, topic: string): string | null {
  try {
    const repo = loadProject(o.paths, topic).config.results_repository;
    if (!repo) return null;
    const base = repo.url.replace(/\/+$/, "").replace(/\.git$/, "");
    return `${base}/edit/${encodeURIComponent(repo.branch)}/${MOBILE_INBOX_PATH}`;
  } catch {
    return null;
  }
}

export function mobileAppUrl(paths: Paths): string | null {
  const file = join(paths.root, ".everloop", "mobile-app.json");
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { url?: string };
    return raw.url?.trim() || null;
  } catch {
    return null;
  }
}

function mobileQrBridgeBase(paths: Paths): string | null {
  const file = join(paths.root, ".everloop", "mobile-app.json");
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { studioUrl?: string; url?: string };
    if (raw.studioUrl?.trim()) return `${raw.studioUrl.trim().replace(/\/+$/, "")}/qr-open.html`;
    return null;
  } catch {
    return null;
  }
}

/**
 * Genera una página HTML local (en .everloop/, ignorado por git) con un QR
 * que conecta la app móvil con el token de GitHub sin enviarlo por red.
 */
export async function createMobileQrPage(o: Office): Promise<string> {
  const appUrl = mobileAppUrl(o.paths);
  const qrBridge = mobileQrBridgeBase(o.paths);
  const token = process.env.EVERLOOP_GITHUB_TOKEN?.trim();
  if (!token) throw new Error("falta EVERLOOP_GITHUB_TOKEN en Equipo y ajustes -> Llaves y tokens");

  const connectQuery = buildMobileConnectParams(o.paths.root).toString();
  const bridgeUrl = qrBridge
    ? `${qrBridge}#${connectQuery}`
    : appUrl
      ? `${appUrl}/open.html#token=${encodeURIComponent(token)}`
      : `everloop://connect?${connectQuery}`;
  const androidQrSvg = await QRCode.toString(bridgeUrl, { type: "svg", margin: 2, width: 260, color: { dark: "#171412", light: "#ffffff" } });
  const webQrSvg = appUrl
    ? await QRCode.toString(`${appUrl}/#token=${encodeURIComponent(token)}`, { type: "svg", margin: 2, width: 210, color: { dark: "#171412", light: "#ffffff" } })
    : "";
  const apkReleaseUrl = appUrl ? `${appUrl}/EverLoop-Studio.apk` : "https://github.com/ZorakD/everloop-ideas-android/releases/latest";

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Conectar tu celular — EverLoop Ideas</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #171412; color: #f6f1ea; font-family: system-ui, -apple-system, sans-serif; padding: 24px; }
    .card { max-width: 520px; width: 100%; background: #221e1b; border: 1px solid rgba(255,245,232,0.12); border-radius: 22px; padding: 26px; text-align: center; display: grid; gap: 14px; }
    h1 { margin: 0; font-size: 21px; }
    p { margin: 0; color: #b5aba0; font-size: 14px; line-height: 1.5; }
    .qr { background: #fff; padding: 14px; border-radius: 16px; display: inline-grid; place-items: center; margin: 4px auto; }
    .qr svg { display: block; width: 240px; height: 240px; }
    ol { text-align: left; margin: 4px 0 0; padding-left: 20px; color: #d6cec5; font-size: 13.5px; line-height: 1.6; }
    a { color: #f2a24c; }
    details { text-align: left; background: #1b1815; border: 1px solid rgba(255,245,232,0.08); border-radius: 14px; padding: 10px 14px; }
    summary { cursor: pointer; font-size: 13px; color: #c7bdb2; font-weight: 600; }
    small { color: #8c8278; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Conectar App Android (EverLoop Ideas)</h1>
    <p>Apunta la <b>cámara normal</b> de tu celular a este QR para conectar tu app en 1 toque:</p>
    <div class="qr">${androidQrSvg}</div>
    <ol>
      <li>Abre la <b>cámara normal</b> de tu celular y toca el enlace que aparece sobre este QR.</li>
      <li>Se abrirá una pantalla rápida y saltará directo a tu app <b>EverLoop Ideas</b> (o toca el botón naranja <b>Abrir EverLoop Ideas</b>).</li>
      <li>Listo: arriba a la derecha pasará a verde (<b>Conectado</b>) y ya puedes anotar ideas incluso en modo avión.</li>
    </ol>
    <p style="font-size:12.5px">¿Necesitas bajar o actualizar el APK? <a href="${apkReleaseUrl}" target="_blank" rel="noreferrer">Descargar EverLoop-Ideas.apk</a></p>
    ${webQrSvg ? `<details><summary>Ver QR alternativo para usar solo en Chrome</summary><div style="text-align:center;margin-top:12px"><div class="qr">${webQrSvg}</div></div></details>` : ""}
    <small>Privado y local: el token viaja solo en el fragmento # (nunca a Vercel) y esta página se borra sola en 5 minutos.</small>
  </div>
</body>
</html>`;

  const dir = join(o.paths.root, ".everloop");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "connect-phone.html");
  writeAtomic(file, html);
  setTimeout(() => {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // Ignore cleanup failure.
    }
  }, 5 * 60_000).unref();
  return file;
}

/** Importa ideas escritas desde el celular en inbox-ideas.md del repositorio privado de resultados. */
export async function syncMobileInbox(o: Office, defaultTopic: string, fetcher: typeof fetch = fetch): Promise<{ added: number; topics: string[]; editUrl: string | null }> {
  const project = loadProject(o.paths, defaultTopic);
  const repo = project.config.results_repository;
  if (!repo) throw new Error("no hay repositorio de resultados configurado en lab.yaml");
  const token = process.env[repo.token_env];
  if (!token) throw new Error(`falta ${repo.token_env} en Llaves y tokens para sincronizar desde el celular`);

  const slug = new URL(repo.url).pathname.replace(/^\//, "").replace(/\.git$/, "");
  const apiUrl = `https://api.github.com/repos/${slug}/contents/${MOBILE_INBOX_PATH}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "everloop" };

  const res = await fetcher(`${apiUrl}?ref=${encodeURIComponent(repo.branch)}`, { headers, signal: AbortSignal.timeout(12_000) });
  if (res.status === 404) {
    const createRes = await fetcher(apiUrl, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        message: "Initialize mobile ideas inbox",
        branch: repo.branch,
        content: Buffer.from(MOBILE_INBOX_TEMPLATE, "utf8").toString("base64"),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!createRes.ok) throw new Error(`GitHub respondió ${createRes.status} al crear ${MOBILE_INBOX_PATH}`);
    return { added: 0, topics: [], editUrl: mobileInboxUrl(o, defaultTopic) };
  }
  if (!res.ok) throw new Error(`GitHub respondió ${res.status} al leer ${MOBILE_INBOX_PATH}`);

  const file = (await res.json()) as { sha: string; content?: string };
  const markdown = Buffer.from((file.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
  const validTopics = listTopics(o.paths);
  const fallbackTopic = defaultTopic || activeTopic(o.paths) || "oiga-esto";
  const parsed = parseMobileInbox(markdown, fallbackTopic, validTopics);
  if (!parsed.length) return { added: 0, topics: [], editUrl: mobileInboxUrl(o, defaultTopic) };

  const sharedMode = isSharedContentTopic(o.paths, fallbackTopic);
  const touched = new Set<string>();
  let added = 0;

  if (sharedMode) {
    const board = readStudio(o.paths, fallbackTopic);
    for (const entry of parsed) {
      const exists = board.items.some((i) => i.title.toLowerCase() === entry.title.toLowerCase());
      if (exists) continue;
      board.items.unshift({
        id: slugId(entry.title, board.items),
        title: entry.title,
        note: entry.note ? `${entry.note} (capturada desde el celular)` : "Capturada desde el celular",
        group: autoCategorize(entry.title, entry.note),
        channels: entry.channels,
        status: "seed",
        stage: "idea",
        dates: {},
        updatedAt: new Date().toISOString().slice(0, 10),
      });
      added++;
      for (const ch of entry.channels.length ? entry.channels : ["banco compartido"]) touched.add(ch);
    }
    if (added > 0) await saveStudio(o, fallbackTopic, board);
  } else {
    const boards = new Map<string, StudioBoard>();
    for (const entry of parsed) {
      const board = boards.get(entry.topic) ?? readStudio(o.paths, entry.topic);
      boards.set(entry.topic, board);
      const exists = board.items.some((i) => i.title.toLowerCase() === entry.title.toLowerCase());
      if (exists) continue;
      board.items.unshift({
        id: slugId(entry.title, board.items),
        title: entry.title,
        note: entry.note ? `${entry.note} (capturada desde el celular)` : "Capturada desde el celular",
        group: autoCategorize(entry.title, entry.note),
        status: "seed",
        stage: "idea",
        dates: {},
        updatedAt: new Date().toISOString().slice(0, 10),
      });
      added++;
      touched.add(entry.topic);
    }
    for (const [t, b] of boards) {
      if (touched.has(t)) await saveStudio(o, t, b);
    }
  }

  // Limpia las líneas ya importadas en inbox-ideas.md para que no se repitan.
  await fetcher(apiUrl, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      message: `Sync ${added} idea(s) from mobile inbox`,
      branch: repo.branch,
      sha: file.sha,
      content: Buffer.from(MOBILE_INBOX_TEMPLATE, "utf8").toString("base64"),
    }),
    signal: AbortSignal.timeout(12_000),
  });

  return { added, topics: [...touched], editUrl: mobileInboxUrl(o, defaultTopic) };
}

// ---------------------------------------------------------------------------
// Sincronización bidireccional con Android: agenda (PC -> celular) y comandos (celular -> PC)

export const MOBILE_AGENDA_PATH = "mobile/agenda.json";
export const MOBILE_COMMANDS_PATH = "mobile/comandos.json";

export interface MobileCommand {
  id: string;
  at?: string;
  type: "update-idea" | "steer" | "bible-note";
  itemId?: string;
  title?: string;
  note?: string;
  appendNote?: string;
  group?: string;
  questions?: string[];
  needsQuestions?: boolean;
  discardReason?: string;
  dates?: ContentDates;
  status?: ContentStatus;
  stage?: ContentStage;
  nextStep?: string;
  channels?: string[];
  text?: string;
}

function githubRepoTarget(o: Office, topic: string): { apiBase: string; branch: string; headers: Record<string, string> } | null {
  try {
    const repo = loadProject(o.paths, topic).config.results_repository;
    if (!repo) return null;
    const token = process.env[repo.token_env]?.trim();
    if (!token) return null;
    const slug = new URL(repo.url).pathname.replace(/^\//, "").replace(/\.git$/, "");
    return {
      apiBase: `https://api.github.com/repos/${slug}/contents`,
      branch: repo.branch,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "everloop" },
    };
  } catch {
    return null;
  }
}

/** Publica una foto liviana de la agenda/pipeline actual en GitHub para la app Android (notificaciones y edición rápida). */
export async function pushMobileAgenda(o: Office, topic: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const gh = githubRepoTarget(o, topic);
  if (!gh) return false;

  const board = readStudio(o.paths, topic);
  const items = board.items
    .filter((i) => i.status !== "discarded")
    .map((i) => ({
      id: i.id,
      title: i.title,
      note: i.note ?? "",
      group: i.group,
      channels: i.channels ?? [],
      ...(i.questions?.length ? { questions: i.questions } : {}),
      ...(i.needsQuestions ? { needsQuestions: true } : {}),
      status: i.status,
      stage: i.stage,
      dates: i.dates,
      nextStep: i.nextStep ?? "",
      updatedAt: i.updatedAt,
    }));

  const payload = {
    updatedAt: new Date().toISOString(),
    channels: board.availableChannels ?? [{ id: topic, label: floorShortLabel(o.paths, topic) }],
    items,
  };
  const encoded = Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8").toString("base64");
  const apiUrl = `${gh.apiBase}/${MOBILE_AGENDA_PATH}`;

  let sha: string | undefined;
  const getRes = await fetcher(`${apiUrl}?ref=${encodeURIComponent(gh.branch)}`, { headers: gh.headers, signal: AbortSignal.timeout(12_000) });
  if (getRes.status === 200) {
    const existing = (await getRes.json()) as { sha?: string; content?: string };
    sha = existing.sha;
    // Evita commits vacíos si la agenda (excluyendo updatedAt) no cambió.
    try {
      const prev = JSON.parse(Buffer.from((existing.content ?? "").replace(/\n/g, ""), "base64").toString("utf8")) as { items?: unknown };
      if (JSON.stringify(prev.items) === JSON.stringify(payload.items)) return false;
    } catch {
      // Reescribir si el anterior estaba corrupto.
    }
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub respondió ${getRes.status} al consultar ${MOBILE_AGENDA_PATH}`);
  }

  const putRes = await fetcher(apiUrl, {
    method: "PUT",
    headers: { ...gh.headers, "content-type": "application/json" },
    body: JSON.stringify({
      message: "Sync studio agenda for Android app",
      branch: gh.branch,
      ...(sha ? { sha } : {}),
      content: encoded,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!putRes.ok) throw new Error(`GitHub respondió ${putRes.status} al guardar ${MOBILE_AGENDA_PATH}`);
  return true;
}

/** Aplica cambios de fechas, piezas marcadas como grabadas, notas para la Biblia personal e instrucciones al Showrunner enviadas desde el celular. */
export async function syncMobileCommands(o: Office, defaultTopic: string, fetcher: typeof fetch = fetch): Promise<{ updatedIdeas: number; steered: number; bibleNotes: number }> {
  const gh = githubRepoTarget(o, defaultTopic);
  if (!gh) return { updatedIdeas: 0, steered: 0, bibleNotes: 0 };

  const apiUrl = `${gh.apiBase}/${MOBILE_COMMANDS_PATH}`;
  const getRes = await fetcher(`${apiUrl}?ref=${encodeURIComponent(gh.branch)}`, { headers: gh.headers, signal: AbortSignal.timeout(12_000) });
  if (getRes.status === 404) return { updatedIdeas: 0, steered: 0, bibleNotes: 0 };
  if (!getRes.ok) throw new Error(`GitHub respondió ${getRes.status} al leer ${MOBILE_COMMANDS_PATH}`);

  const file = (await getRes.json()) as { sha: string; content?: string };
  let parsed: { commands?: MobileCommand[] };
  try {
    parsed = JSON.parse(Buffer.from((file.content ?? "").replace(/\n/g, ""), "base64").toString("utf8")) as { commands?: MobileCommand[] };
  } catch {
    return { updatedIdeas: 0, steered: 0, bibleNotes: 0 };
  }
  const commands = Array.isArray(parsed.commands) ? parsed.commands : [];
  if (!commands.length) return { updatedIdeas: 0, steered: 0, bibleNotes: 0 };

  const fallbackTopic = defaultTopic || activeTopic(o.paths) || "oiga-esto";
  const validTopics = new Set(listTopics(o.paths));
  const board = readStudio(o.paths, fallbackTopic);
  const today = new Date().toISOString().slice(0, 10);
  let boardDirty = false;
  let updatedIdeas = 0;
  let steered = 0;
  let bibleNotes = 0;

  for (const cmd of commands) {
    if (!cmd || typeof cmd !== "object") continue;
    if (cmd.type === "update-idea" && (cmd.itemId || cmd.title)) {
      const idx = board.items.findIndex(
        (i) => (cmd.itemId && i.id === cmd.itemId) || (cmd.title && i.title.trim().toLowerCase() === cmd.title.trim().toLowerCase()),
      );
      if (idx < 0) continue;
      const prev = board.items[idx]!;
      const mergedDates = cmd.dates ? cleanDates({ ...prev.dates, ...cmd.dates }) : prev.dates;
      const nextStage = cmd.stage && (STAGES as readonly string[]).includes(cmd.stage) ? cmd.stage : prev.stage;
      let nextStatus = cmd.status && (STATUSES as readonly string[]).includes(cmd.status) ? cmd.status : prev.status;
      if (cmd.stage === "published") nextStatus = "published";
      else if (cmd.dates && Object.keys(mergedDates).length > 0 && nextStatus === "seed") nextStatus = "pipeline";
      const nextTitle = typeof cmd.title === "string" && cmd.title.trim().length >= 2 ? cmd.title.trim().slice(0, 200) : prev.title;
      let nextNote = prev.note;
      if (typeof cmd.note === "string") {
        nextNote = cmd.note.trim().slice(0, 2000);
      }
      if (typeof cmd.appendNote === "string" && cmd.appendNote.trim().length > 0) {
        const cleanBase = /^capturada desde el celular$/i.test(nextNote.trim()) ? "" : nextNote.trim();
        const added = cmd.appendNote.trim();
        nextNote = (cleanBase ? `${cleanBase}\n\n[Contexto móvil]: ${added}` : added).slice(0, 2000);
      }
      const nextGroup = typeof cmd.group === "string" ? autoCategorize(nextTitle, nextNote, cmd.group) : prev.group;
      const nextChannels = Array.isArray(cmd.channels)
        ? cmd.channels.map((c) => String(c).trim().toLowerCase()).filter((c) => validTopics.has(c))
        : prev.channels;
      const nextQuestions = Array.isArray(cmd.questions)
        ? cmd.questions.filter((q): q is string => typeof q === "string" && q.trim().length > 0).map((q) => q.trim().slice(0, 300))
        : prev.questions;
      const nextNeedsQuestions = typeof cmd.needsQuestions === "boolean" ? cmd.needsQuestions : prev.needsQuestions;
      board.items[idx] = {
        ...prev,
        title: nextTitle,
        note: nextNote,
        group: nextGroup,
        ...(board.shared && nextChannels !== undefined ? { channels: nextChannels } : {}),
        ...(nextQuestions !== undefined ? { questions: nextQuestions } : {}),
        ...(nextNeedsQuestions !== undefined ? { needsQuestions: nextNeedsQuestions } : {}),
        dates: mergedDates,
        status: nextStatus,
        stage: nextStage,
        ...(typeof cmd.nextStep === "string" ? { nextStep: cmd.nextStep.trim().slice(0, 400) } : {}),
        ...(typeof cmd.discardReason === "string" ? { discardReason: cmd.discardReason.trim().slice(0, 400) } : {}),
        updatedAt: today,
        touchedAt: Date.now(),
      };
      boardDirty = true;
      updatedIdeas++;
    } else if (cmd.type === "steer" && typeof cmd.text === "string" && cmd.text.trim()) {
      const cleanText = `[Desde el celular] ${cmd.text.trim().slice(0, 4000)}`;
      const targets = (cmd.channels ?? [])
        .map((c) => c.trim().toLowerCase())
        .filter((c) => validTopics.has(c));
      const finalTargets = targets.length ? targets : [fallbackTopic];
      for (const t of finalTargets) {
        const direction = addDirection(projectDir(o.paths, t), cleanText);
        if (readState(o.paths, t).memory_store_id) {
          try {
            await o.memory(t).write(DIRECTION_PATH, direction);
          } catch {
            // Queda guardado en local si no hay conexión con Anthropic.
          }
        }
      }
      steered++;
    } else if (cmd.type === "bible-note" && typeof cmd.text === "string" && cmd.text.trim()) {
      await appendCreatorBibleNote(o, fallbackTopic, cmd.text.trim().slice(0, 3000), "Nota desde el celular");
      bibleNotes++;
    }
  }

  if (boardDirty) await saveStudio(o, fallbackTopic, board);

  // Limpia los comandos ya aplicados en GitHub.
  await fetcher(apiUrl, {
    method: "PUT",
    headers: { ...gh.headers, "content-type": "application/json" },
    body: JSON.stringify({
      message: `Apply ${updatedIdeas + steered + bibleNotes} command(s) from Android app`,
      branch: gh.branch,
      sha: file.sha,
      content: Buffer.from(JSON.stringify({ commands: [] }, null, 2) + "\n", "utf8").toString("base64"),
    }),
    signal: AbortSignal.timeout(12_000),
  });

  return { updatedIdeas, steered, bibleNotes };
}

/** Sincronización completa celular <-> PC: importa ideas, aplica cambios/órdenes y publica la agenda actualizada. */
export async function syncAllMobile(
  o: Office,
  topic: string,
  fetcher: typeof fetch = fetch,
): Promise<{ added: number; topics: string[]; updatedIdeas: number; steered: number; bibleNotes: number; agendaPushed: boolean }> {
  const inbox = await syncMobileInbox(o, topic, fetcher);
  const cmds = await syncMobileCommands(o, topic, fetcher);
  let agendaPushed = false;
  try {
    agendaPushed = await pushMobileAgenda(o, topic, fetcher);
  } catch {
    // No bloquear el resultado principal si falla publicar la agenda.
  }
  return { added: inbox.added, topics: inbox.topics, updatedIdeas: cmds.updatedIdeas, steered: cmds.steered, bibleNotes: cmds.bibleNotes, agendaPushed };
}

const MILESTONE_ES: Record<keyof ContentDates, string> = {
  script: "Guion",
  shoot: "Grabación",
  edit: "Edición",
  publish: "Publicación",
};

const QUEST_HINT_BY_STAGE: Record<ContentStage, string> = {
  idea: "Aterriza las 3 preguntas o lanza Fase 1 (3 caminos)",
  premise: "Elige tu camino favorito y pasa a Fase 2 (Guion)",
  script: "Valida el guion y genera la Escaleta A/V",
  rundown: "Lista para grabar",
  edit: "En edición y montaje",
  published: "Publicada",
};

function cleanNoteText(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  return /^capturada desde el celular$/i.test(s) ? "" : s;
}

function buildPieceQuestEntry(item: StudioItem, tier: QuestTier, today: string): QuestLogEntry {
  const tierLabel = tier === "main" ? "Principal" : tier === "secondary" ? "Secundaria" : "Terciaria";
  const cleanNote = cleanNoteText(item.note);
  const hasQuestions = Boolean(item.questions && item.questions.length > 0);
  const hasContext = cleanNote.length >= 40 && !hasQuestions;

  let overdueLabel: string | undefined;
  for (const key of ["script", "shoot", "edit", "publish"] as const) {
    if (key === "shoot" && item.status === "filmed") continue;
    const d = item.dates[key];
    if (d && d <= today) {
      overdueLabel = d === today ? `${MILESTONE_ES[key]} hoy` : `${MILESTONE_ES[key]} pendiente (${d})`;
      break;
    }
  }

  if (item.stage === "idea") {
    const hasClips = item.status === "filmed";
    if (hasQuestions) {
      return {
        id: `q-${item.id}`,
        tier,
        tierLabel,
        title: item.title,
        objective: `Paso 1/5 · Responde ${item.questions!.length} pregunta${item.questions!.length === 1 ? "" : "s"}`,
        stepNum: 1,
        totalSteps: 5,
        guide: "Responde por voz la pregunta disparadora para aterrizar el enfoque y luego lanza los 3 caminos.",
        cta: "🎙️ Responder por voz",
        costTag: "Gratis · $0",
        action: "context",
        ideaId: item.id,
        stage: item.stage,
        status: item.status,
        hasContext,
        hasQuestions: true,
        overdueLabel,
      };
    }
    if (!hasContext) {
      return {
        id: `q-${item.id}`,
        tier,
        tierLabel,
        title: item.title,
        objective: hasClips ? "Paso 1/5 · Tienes clips: cuenta qué quieres enfocar" : "Paso 1/5 · Cuéntale contexto rápido por voz",
        stepNum: 1,
        totalSteps: 5,
        guide: hasClips
          ? "Ya tienes clips grabados, pero aún no hemos hecho los 3 caminos. Cuenta brevemente qué clips tienes o qué quieres destacar."
          : "Háblale 30 segundos por voz contando qué pasó realmente para que el equipo no invente hechos.",
        cta: "🎙️ Dar contexto",
        costTag: "Gratis · $0",
        action: "context",
        ideaId: item.id,
        stage: item.stage,
        status: item.status,
        hasContext: false,
        hasQuestions: false,
        overdueLabel,
      };
    }
    return {
      id: `q-${item.id}`,
      tier,
      tierLabel,
      title: item.title,
      objective: hasClips ? "Paso 2/5 · Tienes clips: pedir los 3 caminos" : "Paso 2/5 · Pedir los 3 caminos (Fase 1)",
      stepNum: 2,
      totalSteps: 5,
      guide: hasClips
        ? "Ya tienes material grabado y nota base. Pide la Fase 1 para que el equipo investigue y arme 3 caminos que aprovechen tus clips."
        : "Ya tiene tu contexto real guardado. Lanza la Fase 1 para que el equipo investigue y te proponga 3 caminos narrativos en el Tablero.",
      cta: "▶ Pedir 3 caminos",
      costTag: "~$0.30–$0.80",
      action: "launch-phase",
      ideaId: item.id,
      stage: item.stage,
      status: item.status,
      hasContext: true,
      hasQuestions: false,
      overdueLabel,
    };
  }

  if (item.stage === "premise") {
    return {
      id: `q-${item.id}`,
      tier,
      tierLabel,
      title: item.title,
      objective: "Paso 3/5 · 3 caminos listos: elegir y pasar a Guion",
      stepNum: 3,
      totalSteps: 5,
      guide: "Lee los 3 caminos aquí mismo en 1 clic, elige tu favorito (o combina dos) por voz y lanza la Fase 2 (Guion + 3 ganchos + ideas de portada).",
      cta: "✦ Elegir camino y pasar a Guion",
      costTag: "~$0.35–$0.80",
      action: "launch-phase",
      ideaId: item.id,
      stage: item.stage,
      status: item.status,
      hasContext: true,
      overdueLabel,
      ...(item.deliverables?.length ? { deliverables: item.deliverables } : {}),
    };
  }

  if (item.stage === "script") {
    return {
      id: `q-${item.id}`,
      tier,
      tierLabel,
      title: item.title,
      objective: "Paso 4/5 · Revisar guion y armar Escaleta A/V",
      stepNum: 4,
      totalSteps: 5,
      guide: "Abre tu guion aquí mismo en 1 clic. Cuando te guste cómo suena en tu voz, genera la Fase 3 (Escaleta técnica A/V a 2 columnas + B-roll para grabar).",
      cta: "🎬 Armar Escaleta A/V",
      costTag: "~$0.20–$0.45",
      action: "launch-phase",
      ideaId: item.id,
      stage: item.stage,
      status: item.status,
      hasContext: true,
      overdueLabel,
      ...(item.deliverables?.length ? { deliverables: item.deliverables } : {}),
    };
  }

  if (item.stage === "rundown") {
    return {
      id: `q-${item.id}`,
      tier,
      tierLabel,
      title: item.title,
      objective: "Paso 4/5 · Escaleta lista: grabar y pasar a Edición",
      stepNum: 4,
      totalSteps: 5,
      guide: "Tu escaleta ya está lista. Cuando termines de grabar tu A-roll/VO (y la foto fija para el Thumbnail), pásala a Edición.",
      cta: "🎥 Ya grabé · Pasar a Edición",
      costTag: "Gratis · $0",
      action: "mark-filmed",
      ideaId: item.id,
      stage: item.stage,
      status: item.status,
      hasContext: true,
      overdueLabel,
      ...(item.deliverables?.length ? { deliverables: item.deliverables } : {}),
    };
  }

  return {
    id: `q-${item.id}`,
    tier,
    tierLabel,
    title: item.title,
    objective: "Paso 5/5 · Kit de publicación + Portada",
    stepNum: 5,
    totalSteps: 5,
    guide: "Pide en 1 clic tu Kit de publicación copiable (3 recomendaciones de Thumbnail/Portada, títulos, capítulos desde 00:00, descripción y textos por red).",
    cta: "✨ Generar Kit + Portada",
    costTag: "~$0.15–$0.35",
    action: "launch-phase",
    ideaId: item.id,
    stage: item.stage,
    status: item.status,
    hasContext: true,
    overdueLabel,
    ...(item.deliverables?.length ? { deliverables: item.deliverables } : {}),
  };
}

const SLUG_STOPWORDS = new Set([
  "me", "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "en", "y", "o", "a",
  "con", "por", "para", "que", "como", "sobre", "es", "se", "mi", "mis", "tu", "sus", "no", "si", "lo",
]);

function stemTokens(raw: string): string[] {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !SLUG_STOPWORDS.has(w));
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  if (min >= 5) return a.slice(0, 4) === b.slice(0, 4);
  if (min === 4) return a.slice(0, 3) === b.slice(0, 3);
  return false;
}

const DELIVERABLE_PREFIXES: ReadonlyArray<{ prefix: string; kind: DeliverableKind; label: string; minStage?: ContentStage }> = [
  { prefix: "/premises/", kind: "premise", label: "3 Caminos", minStage: "premise" },
  { prefix: "/scripts/", kind: "script", label: "Guion", minStage: "script" },
  { prefix: "/kits/", kind: "kit", label: "Kit + Portada", minStage: "edit" },
  { prefix: "/research/", kind: "research", label: "Investigación" },
];

const STAGE_ORDER_NUM: Record<ContentStage, number> = {
  idea: 0,
  premise: 1,
  script: 2,
  rundown: 3,
  edit: 4,
  published: 5,
};

/** Pure matcher connecting memory store deliverable paths (/premises/, /scripts/, /kits/, /research/) to StudioItems and advancing stage monotonically. */
export function matchDeliverablesToItems(
  items: readonly StudioItem[],
  files: ReadonlyArray<{ path: string; topic: string }>,
): { items: StudioItem[]; changed: boolean } {
  const itemTokens = items.map((it) => ({
    item: it,
    tokens: stemTokens(`${it.id} ${it.title}`),
  }));

  const byItemId = new Map<string, IdeaDeliverable[]>();
  const minStageByItemId = new Map<string, ContentStage>();

  for (const file of files) {
    if (file.path.endsWith("/index.md")) continue;
    const spec = DELIVERABLE_PREFIXES.find((d) => file.path.startsWith(d.prefix));
    if (!spec) continue;
    const base = (file.path.split("/").pop() ?? "").replace(/\.(md|txt|json)$/i, "");
    if (!base) continue;
    const slugNorm = base.toLowerCase();
    const slugToks = stemTokens(base);
    if (!slugToks.length) continue;

    let bestId: string | null = null;
    let bestScore = 0;

    for (const { item, tokens } of itemTokens) {
      if (item.status === "discarded") continue;
      if (slugNorm === item.id.toLowerCase() || (item.id.length >= 6 && slugNorm.includes(item.id.toLowerCase()))) {
        bestId = item.id;
        bestScore = 100;
        break;
      }
      let hits = 0;
      for (const st of slugToks) {
        if (tokens.some((itTok) => tokensMatch(st, itTok))) hits++;
      }
      const ratio = hits / slugToks.length;
      const qualifies = (slugToks.length === 1 && hits === 1 && slugToks[0]!.length >= 5) || (hits >= 2 && ratio >= 0.6);
      if (!qualifies) continue;
      const score = hits * 10 + ratio;
      if (score > bestScore) {
        bestScore = score;
        bestId = item.id;
      }
    }

    if (!bestId) continue;
    const list = byItemId.get(bestId) ?? [];
    if (!list.some((d) => d.path === file.path && d.topic === file.topic)) {
      list.push({ kind: spec.kind, label: spec.label, path: file.path, topic: file.topic });
      byItemId.set(bestId, list);
    }
    if (spec.minStage) {
      const prevMin = minStageByItemId.get(bestId);
      if (!prevMin || STAGE_ORDER_NUM[spec.minStage] > STAGE_ORDER_NUM[prevMin]) {
        minStageByItemId.set(bestId, spec.minStage);
      }
    }
  }

  const kindOrder: Record<DeliverableKind, number> = { kit: 0, script: 1, premise: 2, research: 3 };
  let changed = false;
  const nextItems = items.map((item) => {
    const matched = byItemId.get(item.id);
    if (!matched?.length) return item;
    const sorted = [...matched].sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.path.localeCompare(b.path));
    const minStage = minStageByItemId.get(item.id);
    let nextStage = item.stage;
    let nextStatus = item.status;
    if (minStage && item.status !== "published" && STAGE_ORDER_NUM[minStage] > STAGE_ORDER_NUM[item.stage]) {
      nextStage = minStage;
      if (nextStatus === "seed") nextStatus = "pipeline";
    }
    const prevJson = JSON.stringify(item.deliverables ?? []);
    const nextJson = JSON.stringify(sorted);
    if (nextStage === item.stage && nextStatus === item.status && prevJson === nextJson) {
      return item;
    }
    changed = true;
    return {
      ...item,
      stage: nextStage,
      status: nextStatus,
      deliverables: sorted,
    };
  });

  return { items: nextItems, changed };
}

const lastDeliverableSyncByTopic = new Map<string, number>();

/** Lists remote memory deliverables ($0, no LLM calls) across content channels and syncs matched deliverables + stage progression into the local board. */
export async function syncDeliverablesFromMemory(o: Office, topic: string, force = false): Promise<boolean> {
  if (!isSharedContentTopic(o.paths, topic)) return false;
  const now = Date.now();
  if (!force && now - (lastDeliverableSyncByTopic.get(topic) ?? 0) < 45_000) return false;
  lastDeliverableSyncByTopic.set(topic, now);

  const topicsToScan = contentTopics(o.paths);
  const collected: Array<{ path: string; topic: string }> = [];
  for (const t of topicsToScan) {
    if (!readState(o.paths, t).memory_store_id) continue;
    try {
      const files = await o.memory(t).list();
      for (const f of files) {
        if (DELIVERABLE_PREFIXES.some((d) => f.path.startsWith(d.prefix))) {
          collected.push({ path: f.path, topic: t });
        }
      }
    } catch {
      // Offline or unprovisioned channel: ignore gracefully.
    }
  }
  if (!collected.length) return false;

  const board = readStudio(o.paths, topic);
  const { items, changed } = matchDeliverablesToItems(board.items, collected);
  if (!changed) return false;
  board.items = items;
  await saveStudio(o, topic, board, { skipGCal: true });
  return true;
}

/** Calcula en <1ms el Rastreador de Misiones estilo Path of Exile (Principal, Secundarias, Terciarias) ordenado por trayecto real. */
export function computeActiveQuest(
  paths: Paths,
  topic: string,
): {
  channels: Array<{ id: string; label: string; title?: string }>;
  quest: ActiveQuest | null;
  quests: QuestLogEntry[];
  questStats: { seeds: number; rawSeeds: number; inFocus: number; filmed: number; pendingNudges: number };
} | null {
  if (!isSharedContentTopic(paths, topic)) return null;
  const board = readStudio(paths, topic);
  const channels = board.availableChannels ?? [];
  const scoped = board.items.filter((i) => i.status !== "discarded" && i.status !== "published" && (!i.channels?.length || i.channels.includes(topic)));
  const today = new Date().toISOString().slice(0, 10);

  const byTrajectory = (list: StudioItem[]): StudioItem[] =>
    list
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => (b.item.touchedAt ?? 0) - (a.item.touchedAt ?? 0) || a.idx - b.idx)
      .map((x) => x.item);

  const inFocusList = byTrajectory(scoped.filter((i) => i.status === "pipeline"));
  const filmedList = byTrajectory(scoped.filter((i) => i.status === "filmed"));
  const seeds = byTrajectory(scoped.filter((i) => i.status === "seed"));
  const rawSeeds = seeds.filter((s) => cleanNoteText(s.note).length < 45 || Boolean(s.questions?.length) || Boolean(s.needsQuestions));

  const quests: QuestLogEntry[] = [];
  const activePool = [...inFocusList, ...filmedList];

  if (activePool.length > 0) {
    // Ordena todas las misiones activas (Principales + Secundarias) por último cambio (`touchedAt` descendente).
    // El color/tier ("main" dorado vs "secondary" azul) es propio de cada misión y NUNCA cambia al trabajar en otra.
    const orderedActive = activePool
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const ta = a.item.touchedAt ?? 0;
        const tb = b.item.touchedAt ?? 0;
        if (ta !== tb) return tb - ta;
        return a.idx - b.idx;
      })
      .map((x) => x.item);

    const visibleActive = orderedActive.slice(0, 7);
    visibleActive.forEach((item, idx) => {
      const ownTier: QuestTier = resolveItemPriority(item, board.items);
      const entry = buildPieceQuestEntry(item, ownTier, today);
      if (idx === 0 && visibleActive.length > 1) entry.isMostRecent = true;
      quests.push(entry);
    });
  } else if (seeds.length > 0) {
    quests.push({
      id: "q-pick-main",
      tier: "main",
      tierLabel: "Principal",
      title: "Elige tus Misiones Principales en el Muro de Post-its",
      objective: `Tienes ${seeds.length} semilla${seeds.length === 1 ? "" : "s"} esperando en el corcho`,
      stepNum: 0,
      totalSteps: 5,
      guide: "Acércate al Muro de Post-its de la pared izquierda y pasa las ideas que quieras priorizar a «Principales» (doradas) o «Secundarias» (azules).",
      cta: "📌 Abrir Muro de Post-its",
      costTag: "Gratis · $0",
      action: "open-postits",
    });
  }

  // Misiones terciarias del estudio (no dependen de una sola idea: rodajes del día, nutrir semillas, calendario, curaduría)
  const dueMilestones = activePool.filter((i) => {
    const shootDue = i.status !== "filmed" && Boolean(i.dates.shoot && i.dates.shoot <= today);
    const pubDue = Boolean(i.dates.publish && i.dates.publish <= today);
    return shootDue || pubDue;
  });
  if (dueMilestones.length > 0) {
    quests.push({
      id: "q-tertiary-due",
      tier: "tertiary",
      tierLabel: "Terciaria",
      title: `Revisar grabaciones / entregas al día (${dueMilestones.length})`,
      objective: "Tienes fechas de grabación o publicación para hoy o vencidas",
      stepNum: 0,
      totalSteps: 0,
      guide: "Abre tu agenda para marcar como grabada lo que ya filmaste o reprogramar la fecha en 1 clic (se actualiza en Google Calendar y tu celular).",
      cta: "📅 Revisar Agenda",
      costTag: "Gratis · $0",
      action: "open-pipeline",
    });
  }

  if (rawSeeds.length > 0) {
    quests.push({
      id: "q-tertiary-seeds",
      tier: "tertiary",
      tierLabel: "Terciaria",
      title: `Nutrir semillas del corcho (${rawSeeds.length})`,
      objective: "Dales contexto por voz o pide preguntas al Showrunner",
      stepNum: 0,
      totalSteps: 0,
      guide: "En cualquier rato libre, entra al Muro de Post-its (o desde tu celular) para contar contexto por voz o correr el Modo psicólogo sobre tus semillas crudas.",
      cta: "📌 Ir al Muro de Post-its",
      costTag: "Gratis · $0",
      action: "open-postits",
    });
  }

  const unscheduledActive = activePool.filter((i) => !i.dates.script && !i.dates.shoot && !i.dates.edit && !i.dates.publish);
  if (unscheduledActive.length > 0) {
    quests.push({
      id: "q-tertiary-dates",
      tier: "tertiary",
      tierLabel: "Terciaria",
      title: "Programar fechas de grabación / publicación",
      objective: `${unscheduledActive.length} pieza${unscheduledActive.length === 1 ? "" : "s"} activa${unscheduledActive.length === 1 ? "" : "s"} sin fecha en calendario`,
      stepNum: 0,
      totalSteps: 0,
      guide: "Ponle fechas tentativas a tus misiones para sincronizarlas con Google Calendar y los recordatorios 5pm/7am de tu Pixel.",
      cta: "📅 Abrir Agenda",
      costTag: "Gratis · $0",
      action: "open-pipeline",
    });
  }

  // Legacy single `quest` summary kept in sync with quests[0]
  let quest: ActiveQuest | null = null;
  const first = quests[0];
  if (first) {
    quest = {
      kind: first.overdueLabel ? "overdue" : first.ideaId ? "focus" : "seed",
      kicker: `${first.tierLabel} · ${first.overdueLabel ?? (first.stage ? STAGE_LABEL[first.stage] : "Estudio")}`,
      title: first.title,
      hint: first.objective,
      cta: first.cta,
      target: first.action === "open-pipeline" ? "pipeline" : "idea-bank",
      ...(first.ideaId ? { ideaId: first.ideaId } : {}),
    };
  }

  const pendingNudges = board.items.filter(needsIdeaNudge).length;

  return {
    channels,
    quest,
    quests,
    questStats: {
      seeds: seeds.length,
      rawSeeds: rawSeeds.length,
      inFocus: inFocusList.length,
      filmed: filmedList.length,
      pendingNudges,
    },
  };
}

// ---------------------------------------------------------------------------
// Curaduría y perfilado del Banco de Ideas (propuesta del Showrunner -> aplicar en 1 clic)

const CURATION_MEMORY_PATH = "/ideas/curaduria.json";

function cleanChannelList(raw: unknown, validChannels: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(validChannels);
  return [...new Set(raw.filter((v): v is string => typeof v === "string").map((v) => v.trim().toLowerCase()).filter((v) => allowed.has(v)))];
}

export function parseCuration(rawText: string | null, validChannels: readonly string[]): CurationProposal | null {
  if (!rawText || !rawText.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    const cleaned = rawText.trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;

  const updates = Array.isArray(parsed.updates)
    ? parsed.updates
        .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === "object" && typeof (u as Record<string, unknown>).title === "string"))
        .map((u) => {
          const questions = Array.isArray(u.questions)
            ? u.questions.filter((q): q is string => typeof q === "string" && q.trim().length > 0).map((q) => q.trim().slice(0, 300)).slice(0, 5)
            : undefined;
          const pillars = cleanPillars(u.pillars);
          return {
            ...(typeof u.id === "string" && u.id.trim() ? { id: u.id.trim() } : {}),
            title: String(u.title).trim().slice(0, 200),
            ...(typeof u.group === "string" && u.group.trim() ? { group: u.group.trim().slice(0, 80) } : {}),
            ...(Array.isArray(u.channels) ? { channels: cleanChannelList(u.channels, validChannels) } : {}),
            ...(typeof u.note === "string" && u.note.trim() ? { note: u.note.trim().slice(0, 2000) } : {}),
            ...(questions?.length ? { questions } : {}),
            ...(pillars ? { pillars } : {}),
            ...(typeof u.reason === "string" && u.reason.trim() ? { reason: u.reason.trim().slice(0, 400) } : {}),
          };
        })
    : [];

  const branches = Array.isArray(parsed.branches)
    ? parsed.branches
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === "object" && typeof (b as Record<string, unknown>).title === "string"))
        .map((b) => ({
          ...(typeof b.fromId === "string" && b.fromId.trim() ? { fromId: b.fromId.trim() } : {}),
          title: String(b.title).trim().slice(0, 200),
          ...(typeof b.group === "string" && b.group.trim() ? { group: b.group.trim().slice(0, 80) } : {}),
          ...(Array.isArray(b.channels) ? { channels: cleanChannelList(b.channels, validChannels) } : {}),
          note: typeof b.note === "string" ? b.note.trim().slice(0, 2000) : "",
          ...(typeof b.reason === "string" && b.reason.trim() ? { reason: b.reason.trim().slice(0, 400) } : {}),
        }))
    : [];

  const synergies = Array.isArray(parsed.synergies)
    ? parsed.synergies
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object" && typeof (s as Record<string, unknown>).title === "string"))
        .map((s) => ({
          title: String(s.title).trim().slice(0, 200),
          ...(Array.isArray(s.fromIds) ? { fromIds: s.fromIds.filter((x): x is string => typeof x === "string") } : {}),
          ...(typeof s.group === "string" && s.group.trim() ? { group: s.group.trim().slice(0, 80) } : {}),
          ...(Array.isArray(s.channels) ? { channels: cleanChannelList(s.channels, validChannels) } : {}),
          note: typeof s.note === "string" ? s.note.trim().slice(0, 2000) : "",
          ...(typeof s.reason === "string" && s.reason.trim() ? { reason: s.reason.trim().slice(0, 400) } : {}),
        }))
    : [];

  const topPicks = Array.isArray(parsed.topPicks)
    ? parsed.topPicks
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object" && typeof (p as Record<string, unknown>).title === "string"))
        .map((p) => ({
          title: String(p.title).trim().slice(0, 200),
          channels: cleanChannelList(p.channels, validChannels),
          why: typeof p.why === "string" ? p.why.trim().slice(0, 400) : "",
        }))
    : [];

  const summary = typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 1000) : "";
  if (!updates.length && !branches.length && !synergies.length && !topPicks.length && !summary) return null;

  const generatedAt = typeof parsed.generatedAt === "string" && parsed.generatedAt.trim() ? parsed.generatedAt.trim() : new Date().toISOString().slice(0, 10);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ generatedAt, summary, topPicks, updates, branches, synergies }))
    .digest("hex")
    .slice(0, 16);

  return { fingerprint, generatedAt, summary, topPicks, updates, branches, synergies };
}

/** Lee la propuesta pendiente de `/ideas/curaduria.json` (memoria remota o semilla local). */
export async function readCuration(o: Office, topic: string): Promise<CurationProposal | null> {
  const validChannels = isSharedContentTopic(o.paths, topic) ? contentTopics(o.paths) : [topic];
  const candidates = isSharedContentTopic(o.paths, topic) ? [topic, ...validChannels.filter((t) => t !== topic)] : [topic];
  const handled = readHandledCuration(o.paths, topic);

  for (const t of candidates) {
    let raw: string | null = null;
    if (readState(o.paths, t).memory_store_id) {
      try {
        raw = await o.memory(t).read(CURATION_MEMORY_PATH);
      } catch {
        raw = null;
      }
    }
    if (!raw) {
      const localFile = join(projectDir(o.paths, t), "memory-seed", "ideas", "curaduria.json");
      if (existsSync(localFile)) raw = readFileSync(localFile, "utf8");
    }
    const proposal = parseCuration(raw, validChannels);
    if (proposal && proposal.fingerprint !== handled) return proposal;
  }
  return null;
}

/** Aplica o descarta en 1 clic la curaduría propuesta por el Showrunner sin perder las notas originales. */
export async function applyCuration(o: Office, topic: string, dismiss = false): Promise<{ updated: number; addedBranches: number; addedSynergies: number; dismissed: boolean }> {
  const proposal = await readCuration(o, topic);
  if (!proposal) throw new Error("no hay ninguna propuesta de perfilado pendiente para aplicar");

  if (dismiss) {
    writeHandledCuration(o.paths, topic, proposal.fingerprint);
    return { updated: 0, addedBranches: 0, addedSynergies: 0, dismissed: true };
  }

  const board = readStudio(o.paths, topic);
  const today = new Date().toISOString().slice(0, 10);
  let updated = 0;
  let addedBranches = 0;
  let addedSynergies = 0;

  for (const u of proposal.updates) {
    const idx = board.items.findIndex((i) => (u.id && i.id === u.id) || i.title.trim().toLowerCase() === u.title.trim().toLowerCase());
    if (idx < 0) continue;
    const prev = board.items[idx]!;
    const prevNote = prev.note.trim();
    const isBoilerplate = !prevNote || /^capturada desde el celular$/i.test(prevNote);
    let nextNote = prevNote;
    if (u.note) {
      if (isBoilerplate || u.note.toLowerCase().includes(prevNote.toLowerCase())) nextNote = u.note;
      else nextNote = `${u.note}\n\nNota original: ${prevNote}`;
    }
    board.items[idx] = {
      ...prev,
      group: u.group ? autoCategorize(prev.title, nextNote, u.group) : prev.group,
      ...(board.shared && u.channels && u.channels.length ? { channels: u.channels } : {}),
      ...(u.questions?.length ? { questions: u.questions } : {}),
      needsQuestions: false,
      ...(u.pillars ? { pillars: { ...(prev.pillars ?? {}), ...u.pillars } } : {}),
      note: nextNote,
      updatedAt: today,
    };
    updated++;
  }

  for (const b of proposal.branches) {
    const exists = board.items.some((i) => i.title.trim().toLowerCase() === b.title.trim().toLowerCase());
    if (exists) continue;
    const note = b.reason ? `${b.note}${b.note ? "\n\n" : ""}Derivado: ${b.reason}` : b.note;
    board.items.unshift({
      id: slugId(b.title, board.items),
      title: b.title,
      note,
      group: autoCategorize(b.title, note, b.group ?? ""),
      ...(board.shared ? { channels: b.channels ?? [] } : {}),
      ...(b.fromId ? { parentId: b.fromId } : {}),
      status: "seed",
      stage: "idea",
      dates: {},
      updatedAt: today,
    });
    addedBranches++;
  }

  for (const s of proposal.synergies) {
    const exists = board.items.some((i) => i.title.trim().toLowerCase() === s.title.trim().toLowerCase());
    if (exists) continue;
    const note = s.reason ? `${s.note}${s.note ? "\n\n" : ""}Por qué funciona: ${s.reason}` : s.note;
    board.items.unshift({
      id: slugId(s.title, board.items),
      title: s.title,
      note,
      group: autoCategorize(s.title, note, s.group ?? ""),
      ...(board.shared ? { channels: s.channels ?? [] } : {}),
      status: "seed",
      stage: "idea",
      dates: {},
      updatedAt: today,
    });
    addedSynergies++;
  }

  writeHandledCuration(o.paths, topic, proposal.fingerprint);
  await saveStudio(o, topic, board);
  void pushMobileAgenda(o, topic).catch(() => {});
  return { updated, addedBranches, addedSynergies, dismissed: false };
}

// ---------------------------------------------------------------------------
// Biblia Personal Viva del Creador (/creator/perfil.md compartida entre canales)

export const CREATOR_BIBLE_MEMORY_PATH = "/creator/perfil.md";

const DEFAULT_CREATOR_BIBLE_TEMPLATE = `# Biblia Personal Viva del Creador

Contexto vital, hobbies, lugares habituales, anécdotas reales y forma natural de expresarse del creador.
El Showrunner y el Guionista consultan este perfil para conectar ideas con vivencias reales (sin inventar hechos) y lo retroalimentan cuando el creador dicta nuevos detalles.

## 1. Raíz, ciudad y mirada cotidiana
_(Agrega aquí dónde naciste, dónde vives y cómo observas tu entorno.)_

## 2. Hogar, mascotas y objetos con historia
_(Detalles cotidianos de tu casa, estudio o mascotas que pueden servir como anclas reales.)_

## 3. Deportes, hobbies, cultura y círculo cercano
_(Deportes que practicas, juegos, cine, libros o dinámicas cotidianas.)_

## 4. Viajes, tecnología vivida y sagas reales
_(Viajes, experiencias memorables o procesos vividos en primera persona.)_

## 5. Huella de voz y expresiones naturales
_(Giros de lenguaje, spanglish o postura personal al conversar.)_

## 6. Bitácora viva auto-retroalimentada
`;

function creatorBibleMasterFile(paths: Paths): string {
  return join(paths.topics, "creator-bible.md");
}

function channelBibleSeedFile(paths: Paths, topic: string): string {
  return join(projectDir(paths, topic), "memory-seed", "creator", "perfil.md");
}

/**
 * Lee la Biblia Personal Viva del creador (`topics/creator-bible.md`), fusionando
 * cualquier apunte nuevo que el Showrunner haya agregado en `/creator/perfil.md`
 * durante una jornada en la nube para que nunca se pierda la auto-retroalimentación.
 */
export async function readCreatorBible(o: Office, topic: string): Promise<{ text: string; syncedChannels: string[] }> {
  const shared = isSharedContentTopic(o.paths, topic);
  const targets = shared ? contentTopics(o.paths) : [topic];
  const master = creatorBibleMasterFile(o.paths);

  let localText = "";
  if (existsSync(master)) {
    localText = readFileSync(master, "utf8");
  } else {
    for (const ch of targets) {
      const seed = channelBibleSeedFile(o.paths, ch);
      if (existsSync(seed)) {
        localText = readFileSync(seed, "utf8");
        break;
      }
    }
  }
  if (!localText.trim()) localText = DEFAULT_CREATOR_BIBLE_TEMPLATE;

  // Revisa si el Showrunner agregó líneas nuevas en la memoria remota de algún canal durante una jornada.
  let merged = localText;
  let dirty = !existsSync(master);
  for (const ch of targets) {
    if (!readState(o.paths, ch).memory_store_id) continue;
    try {
      const remote = await o.memory(ch).read(CREATOR_BIBLE_MEMORY_PATH);
      if (!remote || !remote.trim() || remote.trim() === merged.trim()) continue;
      // Extrae bullets de la bitácora viva remota que aún no estén en el archivo local.
      const remoteBullets = remote
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^-\s+\*\*\[20\d{2}-/.test(l));
      for (const b of remoteBullets) {
        if (!merged.includes(b)) {
          merged = `${merged.trimEnd()}\n${b}\n`;
          dirty = true;
        }
      }
    } catch {
      // Offline o memoria aún no inicializada.
    }
  }

  if (dirty) {
    await saveCreatorBible(o, topic, merged);
  } else {
    // Asegura que los memory-seed locales de cada canal tengan la copia maestra al día.
    for (const ch of targets) {
      const seed = channelBibleSeedFile(o.paths, ch);
      if (!existsSync(seed) || readFileSync(seed, "utf8") !== merged) {
        mkdirSync(join(projectDir(o.paths, ch), "memory-seed", "creator"), { recursive: true });
        writeAtomic(seed, merged);
      }
    }
  }

  return { text: merged, syncedChannels: targets };
}

/** Guarda y sincroniza la Biblia Personal Viva del creador en todos los canales de contenido y en la bóveda privada. */
export async function saveCreatorBible(o: Office, topic: string, rawText: string): Promise<void> {
  const cleanText = `${rawText.replace(/\r\n/g, "\n").trim()}\n`;
  const shared = isSharedContentTopic(o.paths, topic);
  const targets = shared ? contentTopics(o.paths) : [topic];

  mkdirSync(o.paths.topics, { recursive: true });
  writeAtomic(creatorBibleMasterFile(o.paths), cleanText);

  for (const ch of targets) {
    mkdirSync(join(projectDir(o.paths, ch), "memory-seed", "creator"), { recursive: true });
    writeAtomic(channelBibleSeedFile(o.paths, ch), cleanText);
    if (readState(o.paths, ch).memory_store_id) {
      try {
        await o.memory(ch).write(CREATOR_BIBLE_MEMORY_PATH, cleanText);
      } catch {
        // Local seed remains authoritative until next online sync.
      }
    }
  }
  scheduleVaultBackup(o.paths);
}

/** Agrega un nuevo recuerdo, hobby, contexto o expresión dictada por voz a la Bitácora viva de la Biblia Personal. */
export async function appendCreatorBibleNote(o: Office, topic: string, note: string, source = "Nota de voz"): Promise<string> {
  const clean = note.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("escribe o dicta un detalle primero");
  const current = (await readCreatorBible(o, topic)).text;
  const stamp = new Date().toISOString().slice(0, 10);
  const bulletLine = `- **[${stamp} · ${source}]:** ${clean}`;
  const hasSection = /^##\s+.*Bit[aá]cora viva/im.test(current);
  const next = hasSection
    ? `${current.trimEnd()}\n${bulletLine}\n`
    : `${current.trimEnd()}\n\n## 6. Bitácora viva auto-retroalimentada\n${bulletLine}\n`;
  await saveCreatorBible(o, topic, next);
  return next;
}

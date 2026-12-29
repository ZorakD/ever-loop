import {
  ArrowDown,
  ArrowUp,
  Brain,
  Check,
  Clock,
  Crown,
  FileText,
  Film,
  Flame,
  Lightbulb,
  List,
  Minimize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import type { ContentStage, ContentStatus, QuestPriority, StudioItem } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, nameOf, useLoaded } from "./bits.tsx";
import { VOICE_CONTEXT_GUIDES } from "./builds.tsx";
import { useOffice, type View } from "./context.ts";
import { CoverSketchBox } from "./CoverSketch.tsx";
import { useFlipContainer } from "./flip.ts";
import { MicButton } from "./Mic.tsx";
import { playClick, playQuestAdvance } from "./sound.ts";
import { SuggestionsBox } from "./SuggestionsBox.tsx";

export interface PinBoardHudProps {
  topic: string;
  onZoomOut(): void;
  onOpenView(view: View): void;
}

type DropZone = "main" | "secondary" | "seed" | "discarded";

interface CardDropTarget {
  id: string;
  col: "main" | "secondary" | "seed";
  pos: "before" | "after";
}

const STAGE_SHORT: Record<ContentStage, string> = {
  idea: "Idea",
  premise: "3 Caminos",
  script: "Guion",
  rundown: "Escaleta",
  edit: "Edición",
  published: "Publicado",
};

const CHANNEL_LABEL: Record<string, string> = {
  "oiga-esto": "Oiga esto",
  "zorak-d": "ZorakD",
};

function cleanNote(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  return /^capturada desde el celular$/i.test(s) ? "" : s;
}

function isBlankSeedUi(item: StudioItem): boolean {
  if (item.status === "discarded" || item.status === "published" || item.stage !== "idea") return false;
  if (item.nudged) return false;
  const n = cleanNote(item.note);
  if (n.includes("💡")) return false;
  return true;
}

function sortByTrajectory(list: StudioItem[]): StudioItem[] {
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => (b.item.touchedAt ?? 0) - (a.item.touchedAt ?? 0) || a.idx - b.idx)
    .map((x) => x.item);
}

function itemPriorityUi(item: StudioItem, allItems: readonly StudioItem[]): QuestPriority {
  if (item.priority === "main" || item.priority === "secondary") return item.priority;
  const anyExplicitMain = allItems.some((i) => (i.status === "pipeline" || i.status === "filmed") && i.priority === "main");
  if (anyExplicitMain) return "secondary";
  const firstActive = allItems.find((i) => i.status === "pipeline") ?? allItems.find((i) => i.status === "filmed");
  return firstActive?.id === item.id ? "main" : "secondary";
}

function postItPaperKind(item: StudioItem, colKind: "main" | "secondary" | "seed"): string {
  if (colKind === "main") return "gold";
  if (colKind === "secondary") return "sky";
  const ch = item.channels ?? [];
  if (ch.length >= 2) return "mint";
  if (ch[0] === "zorak-d") return "sky";
  if (ch[0] === "oiga-esto") return "amber";
  return "cream";
}

function tiltAngle(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  const steps = [-1.4, -0.8, -0.35, 0.4, 0.85, 1.35];
  return steps[Math.abs(hash) % steps.length]!;
}

function nextStepSummary(item: StudioItem): { label: string; cta: string; kind: "launch" | "to-edit" | "kit" } {
  if (item.stage === "idea") {
    return {
      label: item.status === "filmed" ? "Etapa 1 · Tienes clips grabados (falta armar los 3 caminos)" : "Etapa 1 · Semilla",
      cta: "Pedir 3 caminos",
      kind: "launch",
    };
  }
  if (item.stage === "premise") {
    return {
      label: "Etapa 2 · 3 caminos listos para elegir",
      cta: "Elegir camino y escribir Guion",
      kind: "launch",
    };
  }
  if (item.stage === "script") {
    return {
      label: "Etapa 3 · Guion en borrador",
      cta: "Armar Escaleta A/V",
      kind: "launch",
    };
  }
  if (item.stage === "rundown") {
    return {
      label: "Etapa 4 · Escaleta lista para grabar / montar",
      cta: "Pasar a Edición final",
      kind: "to-edit",
    };
  }
  return {
    label: "Etapa 5 · En edición final",
    cta: "Generar Kit + Portada",
    kind: "kit",
  };
}

function applyOptimisticColReorder(
  list: readonly StudioItem[],
  id: string,
  col: "main" | "secondary" | "seed" | "discarded",
  beforeId: string | null,
): StudioItem[] {
  const items = list.map((x) => ({ ...x }));
  const idx = items.findIndex((i) => i.id === id);
  if (idx < 0) return items;
  const prev = items[idx]!;
  const targetStatus: ContentStatus = col === "seed" ? "seed" : col === "discarded" ? "discarded" : "pipeline";
  const targetPriority: QuestPriority | undefined = col === "main" ? "main" : col === "secondary" ? "secondary" : undefined;
  const prevIsActive = prev.status === "pipeline" || prev.status === "filmed";
  const prevPriority = itemPriorityUi(prev, items);

  const effectiveStatus: ContentStatus =
    targetPriority && prev.status === "filmed" && targetStatus === "pipeline" ? "filmed" : targetStatus;
  const nextPriority: QuestPriority | undefined =
    effectiveStatus === "pipeline" || effectiveStatus === "filmed" ? (targetPriority ?? prevPriority) : prev.priority;

  const inCol = (it: StudioItem): boolean => {
    if (targetPriority !== undefined && (effectiveStatus === "pipeline" || effectiveStatus === "filmed")) {
      return (it.status === "pipeline" || it.status === "filmed") && itemPriorityUi(it, items) === targetPriority;
    }
    return it.status === effectiveStatus;
  };

  const sameCol =
    targetPriority !== undefined ? prevIsActive && prevPriority === targetPriority : prev.status === effectiveStatus;

  const otherVisual = sortByTrajectory(items.filter((it) => it.id !== id && inCol(it)));
  const slots = otherVisual.map((it) => it.touchedAt ?? 0);
  if (sameCol) slots.push(prev.touchedAt ?? 0);

  const moved: StudioItem = {
    ...prev,
    status: effectiveStatus,
    ...(nextPriority ? { priority: nextPriority } : {}),
  };

  const ordered = [...otherVisual];
  if (beforeId && beforeId !== id) {
    const bIdx = ordered.findIndex((it) => it.id === beforeId);
    if (bIdx >= 0) ordered.splice(bIdx, 0, moved);
    else ordered.push(moved);
  } else {
    ordered.push(moved);
  }

  if (!sameCol) {
    const maxBoardTs = items.reduce((m, it) => Math.max(m, it.touchedAt ?? 0), 0);
    const minColTs = slots.length ? Math.min(...slots) : Date.now();
    const landedIdx = ordered.findIndex((it) => it.id === moved.id);
    if (landedIdx <= 0) slots.push(Math.max(Date.now(), maxBoardTs + 10));
    else if (landedIdx >= ordered.length - 1) slots.push(Math.max(1, minColTs - 10));
    else slots.push(([...slots].sort((a, b) => b - a)[landedIdx - 1] ?? Date.now()) - 1);
  }

  const sortedDesc = [...slots].sort((a, b) => b - a);
  let ceiling = sortedDesc[0] || Date.now();
  for (let i = 0; i < ordered.length; i++) {
    const candidate = sortedDesc[i] ?? ceiling - 10;
    const assigned = i === 0 ? Math.max(candidate, 100) : Math.min(candidate, ceiling - 1);
    ordered[i]!.touchedAt = assigned;
    ceiling = assigned;
  }

  const colSet = new Set(ordered.map((it) => it.id));
  const rest = items.filter((it) => it.id !== id && !colSet.has(it.id));
  return [...ordered, ...rest];
}

export function PinBoardHud({ topic, onZoomOut, onOpenView }: PinBoardHudProps) {
  const { act, actOptimistic, busy } = useOffice();
  const board = useLoaded(() => readList("studio", { topic }), `pinboard ${topic}`);
  const flip = useFlipContainer<HTMLElement>();
  const [optimisticItems, setOptimisticItems] = useState<StudioItem[] | null>(null);
  const inFlightReorders = useRef(0);
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickChannel, setQuickChannel] = useState<string>(topic);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overZone, setOverZone] = useState<DropZone | null>(null);
  const [cardDrop, setCardDrop] = useState<CardDropTarget | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [compartment, setCompartment] = useState<"board" | "suggestions">("board");

  useEffect(() => {
    if (inFlightReorders.current === 0) {
      setOptimisticItems(null);
    }
  }, [board.value]);

  useEffect(() => {
    const onChanged = () => board.again();
    window.addEventListener("everloop:studio-changed", onChanged);
    return () => window.removeEventListener("everloop:studio-changed", onChanged);
  }, [board]);

  useLayoutEffect(() => {
    flip.play();
  }, [optimisticItems, board.value, flip]);

  const addQuickPostIt = async (target: "seed" | "main" | "secondary") => {
    const t = quickTitle.trim();
    if (t.length < 2) return;
    const channels = quickChannel === "all" ? [] : quickChannel === "both" ? ["oiga-esto", "zorak-d"] : [quickChannel];
    const toPipeline = target !== "seed";
    const priority = target === "main" ? "main" : target === "secondary" ? "secondary" : undefined;
    if (await act({ action: "add-idea", topic, title: t, note: "", group: "", channels, toPipeline, priority }, "stay")) {
      setQuickTitle("");
      board.again();
      setTimeout(() => board.again(), 2400);
    }
  };

  const reorderTo = async (id: string, col: "main" | "secondary" | "seed" | "discarded", beforeId: string | null) => {
    setDraggingId(null);
    setOverZone(null);
    setCardDrop(null);
    const baseItems = optimisticItems ?? board.value?.items ?? null;
    if (baseItems) {
      flip.snapshot();
      setOptimisticItems(applyOptimisticColReorder(baseItems, id, col, beforeId));
    }
    if (col === "discarded" && selectedId === id) setSelectedId(null);

    const status: ContentStatus = col === "seed" ? "seed" : col === "discarded" ? "discarded" : "pipeline";
    const priority: QuestPriority | undefined = col === "main" ? "main" : col === "secondary" ? "secondary" : undefined;

    inFlightReorders.current += 1;
    const ok = await actOptimistic({ action: "reorder-idea", topic, id, status, beforeId, priority });
    inFlightReorders.current = Math.max(0, inFlightReorders.current - 1);

    if (ok) {
      board.again();
    } else if (baseItems) {
      // Si el guardado falló por algún error, anima suavemente el post-it de vuelta a su posición anterior
      flip.snapshot();
      setOptimisticItems(baseItems);
    }
  };

  const moveZone = (id: string, zone: DropZone) => {
    return void reorderTo(id, zone, null);
  };

  const onDragStart = (e: DragEvent<HTMLElement>, id: string) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
    setDraggingId(id);
  };

  const onDragEnd = () => {
    setDraggingId(null);
    setOverZone(null);
    setCardDrop(null);
  };

  const zoneHandlers = (zone: DropZone) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (overZone !== zone) setOverZone(zone);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null) && overZone === zone) {
        setOverZone(null);
      }
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      const id = e.dataTransfer.getData("text/plain") || draggingId;
      if (id) moveZone(id, zone);
    },
  });

  return (
    <div
      className="pinboard-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          playClick();
          onZoomOut();
        }
      }}
    >
      <section ref={flip.ref} className="pinboard-cork" aria-label="Muro interactivo de Post-its">
        <header className="pinboard-head">
          <div className="pinboard-title">
            <div className="pinboard-compartment-row">
              <div className="compartment-tabs" role="tablist" aria-label="Secciones del muro">
                <button
                  type="button"
                  role="tab"
                  aria-selected={compartment === "board"}
                  data-active={compartment === "board"}
                  onClick={() => (playClick(), setCompartment("board"))}
                >
                  📌 Mis post-its
                </button>
                <Loaded from={board}>
                  {(data) => {
                    const sugCount = data.suggestions?.length ?? 0;
                    return (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={compartment === "suggestions"}
                        data-active={compartment === "suggestions"}
                        data-kind="suggestions"
                        onClick={() => (playClick(), setCompartment("suggestions"))}
                        title="Casilla separada de ideas sugeridas por el equipo según tu Biblia y tus temas (no se mezcla con tus post-its)"
                      >
                        <Lightbulb size={13} aria-hidden />
                        Sugerencias del equipo{sugCount > 0 ? ` (${sugCount})` : ""}
                      </button>
                    );
                  }}
                </Loaded>
              </div>
              {compartment === "board" && (
                <span className="pinboard-kicker">Arrastra arriba o abajo de cualquier tarjeta para ordenar</span>
              )}
            </div>
            {compartment === "board" && (
              <div className="pinboard-channel-pills" role="group" aria-label="Filtrar post-its por canal">
                {([
                  ["all", "Todos"],
                  ["oiga-esto", "Oiga esto"],
                  ["zorak-d", "ZorakD"],
                  ["unassigned", "Por definir"],
                ] as const).map(([id, label]) => (
                  <button
                    type="button"
                    key={id}
                    data-ch={id}
                    aria-pressed={channelFilter === id}
                    onClick={() => (playClick(), setChannelFilter(id))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pinboard-actions">
            {compartment === "board" && (
              <div className="pinboard-search">
                <Search size={14} aria-hidden />
                <input
                  type="text"
                  placeholder="Buscar post-it..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Buscar post-it"
                />
                {query && (
                  <button type="button" className="plain" aria-label="Limpiar búsqueda" onClick={() => setQuery("")}>
                    <X size={13} aria-hidden />
                  </button>
                )}
              </div>
            )}

            {compartment === "board" && (
              <Loaded from={board}>
                {(data) => {
                  const liveItems = optimisticItems ?? data.items;
                  const flagged = liveItems.filter((i) => i.status !== "discarded" && i.status !== "published" && i.needsQuestions).length;
                  const blankCount = liveItems.filter(isBlankSeedUi).length;
                  return (
                    <>
                      {blankCount > 0 && (
                        <button
                          type="button"
                          className="pinboard-tool accent"
                          disabled={busy}
                          onClick={() => void act({ action: "nudge-idea", topic }, "stay").then(() => board.again())}
                          title="Da un empujón corto de 2 líneas a todas las ideas pendientes en tu cola"
                        >
                          <Sparkles size={13} aria-hidden />
                          Dar empujón ({blankCount})
                        </button>
                      )}
                      <button
                        type="button"
                        className="pinboard-tool"
                        onClick={() => onOpenView({ at: "start-on", topic, preset: "psychologist-batch", suggestedUsd: 1 })}
                        title="Sesión profunda con el Showrunner para destrabar semillas dudosas"
                      >
                        <Brain size={14} aria-hidden />
                        Modo psicólogo{flagged > 0 ? ` (${flagged})` : ""}
                      </button>
                    </>
                  );
                }}
              </Loaded>
            )}

            <button
              type="button"
              className="pinboard-tool"
              disabled={busy}
              onClick={() => void act({ action: "sync-mobile", topic }, "stay").then(() => board.again())}
              title="Sincronizar con la app de tu celular"
            >
              <RefreshCw size={14} aria-hidden />
              Sync celular
            </button>

            <button
              type="button"
              className="pinboard-tool"
              onClick={() => onOpenView({ at: "idea-bank" })}
              title="Cambiar a la vista clásica de lista por categorías"
            >
              <List size={14} aria-hidden />
              Vista lista
            </button>

            <button type="button" className="pinboard-tool close" onClick={onZoomOut} title="Alejar al estudio 3D (Espacio o Esc)">
              <Minimize2 size={14} aria-hidden />
              Alejar
            </button>
          </div>
        </header>

        {/* Barra rápida para pegar un nuevo post-it por voz o texto (solo en la pestaña principal de tus post-its) */}
        {compartment === "board" && (
          <form
            className="pinboard-quick"
            onSubmit={(e) => {
              e.preventDefault();
              void addQuickPostIt("seed");
            }}
          >
            <input
              type="text"
              placeholder="Pegar nuevo post-it rápido (se suma a tu cola de Dar empujón)..."
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
            />
            <MicButton
              compact
              label="Dictar nuevo post-it"
              onText={(spoken) => setQuickTitle((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
            />
            <select value={quickChannel} onChange={(e) => setQuickChannel(e.target.value)} aria-label="Canal del nuevo post-it">
              <option value="oiga-esto">Oiga esto</option>
              <option value="zorak-d">ZorakD</option>
              <option value="both">Ambos</option>
              <option value="all">Por definir</option>
            </select>
            <button type="submit" disabled={busy || quickTitle.trim().length < 2}>
              <Plus size={14} aria-hidden />
              En Semillas
            </button>
            <button
              type="button"
              disabled={busy || quickTitle.trim().length < 2}
              onClick={() => void addQuickPostIt("secondary")}
            >
              ◇ Secundaria
            </button>
            <button
              type="button"
              className="focus-btn"
              disabled={busy || quickTitle.trim().length < 2}
              onClick={() => void addQuickPostIt("main")}
            >
              ◆ Principal
            </button>
          </form>
        )}

        <Loaded from={board}>
          {(data) => {
            if (compartment === "suggestions") {
              return (
                <SuggestionsBox
                  topic={topic}
                  suggestions={data.suggestions ?? []}
                  variant="corkboard"
                  onChanged={() => board.again()}
                />
              );
            }
            const q = query.trim().toLowerCase();
            const matches = (i: StudioItem) => {
              if (i.status === "discarded" || i.status === "published") return false;
              if (channelFilter !== "all") {
                const ch = i.channels ?? [];
                if (channelFilter === "unassigned" && ch.length > 0) return false;
                if (channelFilter !== "unassigned" && !ch.includes(channelFilter)) return false;
              }
              if (q && !i.title.toLowerCase().includes(q) && !i.note.toLowerCase().includes(q) && !i.group.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            };

            const liveItems = optimisticItems ?? data.items;
            const activeItems = liveItems.filter(matches);
            const activeQuestPool = activeItems.filter((i) => i.status === "pipeline" || i.status === "filmed");
            const mainItems = sortByTrajectory(activeQuestPool.filter((i) => itemPriorityUi(i, liveItems) === "main"));
            const secondaryItems = sortByTrajectory(activeQuestPool.filter((i) => itemPriorityUi(i, liveItems) === "secondary"));
            const seedItems = sortByTrajectory(activeItems.filter((i) => i.status === "seed"));
            const selected = selectedId ? liveItems.find((i) => i.id === selectedId) ?? null : null;

            const renderOrderedCard = (item: StudioItem, idx: number, colList: StudioItem[], colKind: "main" | "secondary" | "seed") => {
              const dropState = cardDrop?.id === item.id ? cardDrop.pos : null;
              return (
                <PostItNote
                  key={item.id}
                  item={item}
                  colKind={colKind}
                  dragging={draggingId === item.id}
                  dropIndicator={dropState}
                  busy={busy}
                  onDragStart={(e) => onDragStart(e, item.id)}
                  onDragEnd={onDragEnd}
                  onCardDragOver={(e) => {
                    if (!draggingId || draggingId === item.id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    if (overZone !== null) setOverZone(null);
                    if (cardDrop?.id !== item.id || cardDrop.pos !== pos) {
                      setCardDrop({ id: item.id, col: colKind, pos });
                    }
                  }}
                  onCardDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const id = e.dataTransfer.getData("text/plain") || draggingId;
                    if (!id || id === item.id) {
                      setCardDrop(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    const beforeId = pos === "before" ? item.id : colList[idx + 1]?.id ?? null;
                    void reorderTo(id, colKind, beforeId);
                  }}
                  onOpen={() => {
                    playClick();
                    setVoiceDraft("");
                    setSelectedId(item.id);
                  }}
                  onMoveUp={idx > 0 ? () => void reorderTo(item.id, colKind, colList[idx - 1]!.id) : undefined}
                  onMoveDown={idx < colList.length - 1 ? () => void reorderTo(item.id, colKind, colList[idx + 2]?.id ?? null) : undefined}
                  onToggleTier={
                    colKind === "main"
                      ? () => moveZone(item.id, "secondary")
                      : () => moveZone(item.id, "main")
                  }
                  onPostpone={colKind !== "seed" ? () => moveZone(item.id, "seed") : undefined}
                  onDiscard={() => moveZone(item.id, "discarded")}
                />
              );
            };

            return (
              <>
                {data.curation && (
                  <div className="pinboard-curation">
                    <span>
                      <Sparkles size={14} aria-hidden />
                      <b>Propuesta del Showrunner lista:</b> {data.curation.updates.length} ideas con preguntas/perfilado
                      {data.curation.synergies.length > 0 ? ` · ${data.curation.synergies.length} sinergias` : ""}
                    </span>
                    <div>
                      <button
                        type="button"
                        className="apply"
                        disabled={busy}
                        onClick={() => void act({ action: "apply-curation", topic, dismiss: false }, "stay").then(() => board.again())}
                      >
                        <Check size={14} aria-hidden />
                        Aplicar en 1 clic
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void act({ action: "apply-curation", topic, dismiss: true }, "stay").then(() => board.again())}
                      >
                        Descartar
                      </button>
                    </div>
                  </div>
                )}

                <div className="pinboard-columns">
                  {/* COLUMNA 1: MISIONES PRINCIPALES (DORADAS — PUEDES TENER VARIAS) */}
                  <section
                    className="pinboard-col"
                    data-col="focus"
                    data-over={overZone === "main"}
                    {...zoneHandlers("main")}
                  >
                    <header className="pinboard-col-head">
                      <span>
                        <Crown size={15} aria-hidden />
                        <b>◆ Misiones Principales</b>
                      </span>
                      <em>{mainItems.length}</em>
                    </header>
                    <p className="pinboard-col-tip">Elige una o varias. Conservan siempre su color dorado en el rastreador.</p>

                    <div className="postit-stack">
                      {mainItems.length === 0 ? (
                        <div className="pinboard-empty">Arrastra aquí las misiones principales que estés priorizando.</div>
                      ) : (
                        mainItems.map((item, idx) => renderOrderedCard(item, idx, mainItems, "main"))
                      )}
                    </div>
                  </section>

                  {/* COLUMNA 2: MISIONES SECUNDARIAS (AZULES — PARA DESPUÉS) */}
                  <section
                    className="pinboard-col"
                    data-col="filmed"
                    data-over={overZone === "secondary"}
                    {...zoneHandlers("secondary")}
                  >
                    <header className="pinboard-col-head">
                      <span>
                        <Flame size={15} aria-hidden />
                        <b>◇ Secundarias (Para después)</b>
                      </span>
                      <em>{secondaryItems.length}</em>
                    </header>
                    <p className="pinboard-col-tip">Si trabajas en una secundaria, sube de 1.ª en tu lista sin cambiar su color azul.</p>

                    <div className="postit-stack">
                      {secondaryItems.length === 0 ? (
                        <div className="pinboard-empty">Suelta aquí las ideas que quieras trabajar después.</div>
                      ) : (
                        secondaryItems.map((item, idx) => renderOrderedCard(item, idx, secondaryItems, "secondary"))
                      )}
                    </div>
                  </section>

                  {/* COLUMNA 3: SEMILLAS (EN ESPERA / POSPUESTAS) */}
                  <section
                    className="pinboard-col pinboard-col-wide"
                    data-col="seed"
                    data-over={overZone === "seed"}
                    {...zoneHandlers("seed")}
                  >
                    <header className="pinboard-col-head">
                      <span>
                        <Sprout size={15} aria-hidden />
                        <b>Semillas (Banco y pospuestas)</b>
                      </span>
                      <em>{seedItems.length}</em>
                    </header>
                    <p className="pinboard-col-tip">Banco general en reposo. Arrastra aquí para posponer fuera del rastreador.</p>

                    <div className="postit-grid">
                      {seedItems.length === 0 ? (
                        <div className="pinboard-empty">No hay semillas con este filtro.</div>
                      ) : (
                        seedItems.map((item, idx) => renderOrderedCard(item, idx, seedItems, "seed"))
                      )}
                    </div>
                  </section>
                </div>

                {/* Bandeja inferior de zonas rápidas al arrastrar */}
                <footer className="pinboard-dropbar" data-dragging={draggingId !== null}>
                  <div className="drop-pill" data-zone="top" data-over={overZone === "main"} {...zoneHandlers("main")}>
                    <Crown size={15} aria-hidden />
                    <span>Soltar en <b>◆ Principales (doradas)</b></span>
                  </div>
                  <div className="drop-pill" data-zone="secondary" data-over={overZone === "secondary"} {...zoneHandlers("secondary")}>
                    <Flame size={15} aria-hidden />
                    <span>Soltar en <b>◇ Secundarias (azules)</b></span>
                  </div>
                  <div className="drop-pill" data-zone="postpone" data-over={overZone === "seed"} {...zoneHandlers("seed")}>
                    <Clock size={15} aria-hidden />
                    <span>Soltar en <b>Semillas</b></span>
                  </div>
                  <div className="drop-pill" data-zone="discard" data-over={overZone === "discarded"} {...zoneHandlers("discarded")}>
                    <Trash2 size={15} aria-hidden />
                    <span>Soltar para <b>Descartar</b></span>
                  </div>
                </footer>

                {/* Modal limpio y minimalista de Post-it ampliado (cero pared de texto) */}
                {selected && (
                  <PostItInspector
                    topic={topic}
                    item={selected}
                    currentPriority={
                      selected.status === "seed"
                        ? "seed"
                        : itemPriorityUi(selected, liveItems)
                    }
                    voiceDraft={voiceDraft}
                    setVoiceDraft={setVoiceDraft}
                    busy={busy}
                    onClose={() => setSelectedId(null)}
                    onChanged={() => board.again()}
                    onOpenView={onOpenView}
                    onMove={(zone) => moveZone(selected.id, zone)}
                  />
                )}
              </>
            );
          }}
        </Loaded>
      </section>
    </div>
  );
}

function PostItNote({
  item,
  colKind,
  dragging,
  dropIndicator,
  busy,
  onDragStart,
  onDragEnd,
  onCardDragOver,
  onCardDrop,
  onOpen,
  onMoveUp,
  onMoveDown,
  onToggleTier,
  onPostpone,
  onDiscard,
}: {
  item: StudioItem;
  colKind: "main" | "secondary" | "seed";
  dragging: boolean;
  dropIndicator: "before" | "after" | null;
  busy: boolean;
  onDragStart(e: DragEvent<HTMLElement>): void;
  onDragEnd(): void;
  onCardDragOver(e: DragEvent<HTMLElement>): void;
  onCardDrop(e: DragEvent<HTMLElement>): void;
  onOpen(): void;
  onMoveUp?(): void;
  onMoveDown?(): void;
  onToggleTier?(): void;
  onPostpone?(): void;
  onDiscard(): void;
}) {
  const paper = postItPaperKind(item, colKind);
  const tilt = useMemo(() => tiltAngle(item.id), [item.id]);
  const noteText = cleanNote(item.note);
  const ch = item.channels ?? [];
  const chTag = ch.length >= 2 ? "Ambos" : ch[0] ? (CHANNEL_LABEL[ch[0]] ?? ch[0]) : "Por definir";
  const qCount = item.questions?.length ?? 0;
  const stageStepMap: Record<ContentStage, number> = {
    idea: 1,
    premise: 2,
    script: 3,
    rundown: 4,
    edit: 5,
    published: 5,
  };
  const stepNum = stageStepMap[item.stage] ?? 1;

  return (
    <article
      className="postit-card"
      data-flip-id={item.id}
      data-paper={paper}
      data-top={colKind === "main"}
      data-dragging={dragging}
      data-drop={dropIndicator ?? undefined}
      draggable={!busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onCardDragOver}
      onDrop={onCardDrop}
      style={{ "--tilt": `${tilt}deg` } as CSSProperties}
    >
      <i className="postit-pin" aria-hidden />

      <div className="postit-top">
        <span className="postit-meta">
          {colKind === "main" && <em className="postit-crown">◆ Principal</em>}
          {colKind === "secondary" && <em className="postit-sec-badge">◇ Secundaria</em>}
          <span className="postit-ch">{chTag}</span>
          <span className="postit-stage">{STAGE_SHORT[item.stage]}</span>
          {item.deliverables && item.deliverables.length > 0 && (
            <span className="postit-doc-tag">✓ {item.deliverables[0]!.label}</span>
          )}
          {item.status === "filmed" && <span className="postit-stage">📹 Clips</span>}
          {qCount > 0 && <span className="postit-q">🧠 {qCount}</span>}
        </span>

        <div className="postit-quick-btns" onClick={(e) => e.stopPropagation()}>
          {onMoveUp && (
            <button type="button" disabled={busy} title="Subir una posición" onClick={onMoveUp}>
              <ArrowUp size={11} aria-hidden />
            </button>
          )}
          {onMoveDown && (
            <button type="button" disabled={busy} title="Bajar una posición" onClick={onMoveDown}>
              <ArrowDown size={11} aria-hidden />
            </button>
          )}
          {onToggleTier && (
            <button
              type="button"
              disabled={busy}
              title={colKind === "main" ? "Cambiar a Secundaria (azul)" : "Marcar como Principal (dorada)"}
              onClick={() => {
                if (colKind !== "main") playQuestAdvance();
                onToggleTier();
              }}
            >
              {colKind === "main" ? "◇" : "◆"}
            </button>
          )}
          {onPostpone && (
            <button type="button" disabled={busy} title="Posponer a Semillas" onClick={onPostpone}>
              <Pause size={11} aria-hidden />
            </button>
          )}
          <button type="button" disabled={busy} title="Descartar post-it" onClick={onDiscard}>
            <X size={12} aria-hidden />
          </button>
        </div>
      </div>

      <button type="button" className="postit-body" onClick={onOpen}>
        <b>{item.title}</b>
        <p>{noteText ? (noteText.length > 110 ? `${noteText.slice(0, 110)}…` : noteText) : "En blanco · clic para darle un empujón o hablarle"}</p>
      </button>

      {colKind !== "seed" && (
        <div className="postit-progress" aria-label={`Etapa ${stepNum} de 5`}>
          {Array.from({ length: 5 }, (_, i) => {
            const s = i + 1;
            return <i key={s} data-done={s < stepNum} data-now={s === stepNum} />;
          })}
        </div>
      )}
    </article>
  );
}

function PostItInspector({
  topic,
  item,
  currentPriority,
  voiceDraft,
  setVoiceDraft,
  busy,
  onClose,
  onChanged,
  onOpenView,
  onMove,
}: {
  topic: string;
  item: StudioItem;
  currentPriority: "main" | "secondary" | "seed";
  voiceDraft: string;
  setVoiceDraft(v: string | ((prev: string) => string)): void;
  busy: boolean;
  onClose(): void;
  onChanged(): void;
  onOpenView(view: View): void;
  onMove(zone: DropZone): void;
}) {
  const { act } = useOffice();
  const launchTopic = item.channels?.length === 1 ? item.channels[0]! : topic;
  const stepInfo = nextStepSummary(item);
  const existing = cleanNote(item.note);
  const hasQuestions = Boolean(item.questions && item.questions.length > 0);
  const isBlank = isBlankSeedUi(item);

  const toggleChannel = async (chId: string) => {
    const cur = item.channels ?? [];
    const next = cur.includes(chId) ? cur.filter((x) => x !== chId) : [...cur, chId];
    if (await act({ action: "update-idea", topic, id: item.id, channels: next }, "stay")) onChanged();
  };

  const setTier = async (target: "main" | "secondary" | "seed") => {
    if (target === "seed") {
      onMove("seed");
      return;
    }
    if (
      await act(
        {
          action: "update-idea",
          topic,
          id: item.id,
          status: item.status === "seed" ? "pipeline" : item.status,
          priority: target,
        },
        "stay",
      )
    ) {
      onChanged();
    }
  };

  const toggleFilmedClips = async () => {
    const nextStatus: ContentStatus = item.status === "filmed" ? "pipeline" : "filmed";
    if (await act({ action: "update-idea", topic, id: item.id, status: nextStatus }, "stay")) onChanged();
  };

  const saveContextOnly = async () => {
    const text = voiceDraft.trim();
    if (!text) return;
    if (
      await act(
        {
          action: "update-idea",
          topic,
          id: item.id,
          appendNote: text,
          needsQuestions: false,
          ...(hasQuestions ? { questions: [] } : {}),
        },
        "stay",
      )
    ) {
      setVoiceDraft("");
      onChanged();
    }
  };

  const giveNudgeNow = async () => {
    if (await act({ action: "nudge-idea", topic, id: item.id }, "stay")) onChanged();
  };

  const runPrimaryAction = async () => {
    if (voiceDraft.trim()) await saveContextOnly();
    if (stepInfo.kind === "to-edit") {
      if (await act({ action: "update-idea", topic, id: item.id, status: "filmed", stage: "edit" }, "stay")) {
        onChanged();
      }
      return;
    }
    if (stepInfo.kind === "kit") {
      onOpenView({ at: "start-on", topic: launchTopic, ideaId: item.id, preset: "publish-kit" });
      return;
    }
    onOpenView({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "paths" });
  };

  return (
    <div
      className="postit-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <article className="postit-modal" role="dialog" aria-label={item.title}>
        <header className="postit-modal-head">
          <div>
            <span className="postit-modal-kicker">
              {currentPriority === "main" ? "◆ Misión Principal · " : currentPriority === "secondary" ? "◇ Misión Secundaria · " : ""}
              {stepInfo.label}
            </span>
            <h3>{item.title}</h3>
          </div>
          <button type="button" className="plain" aria-label="Cerrar post-it" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className="postit-modal-channels">
          <span>Canal:</span>
          {(["oiga-esto", "zorak-d"] as const).map((chId) => {
            const on = (item.channels ?? []).includes(chId);
            return (
              <button type="button" key={chId} data-ch={chId} aria-pressed={on} disabled={busy} onClick={() => void toggleChannel(chId)}>
                {nameOf(chId)}
              </button>
            );
          })}
          <span className="postit-priority-sep">Prioridad:</span>
          <button
            type="button"
            data-tier-pill="main"
            aria-pressed={currentPriority === "main"}
            disabled={busy}
            onClick={() => void setTier("main")}
          >
            ◆ Principal
          </button>
          <button
            type="button"
            data-tier-pill="secondary"
            aria-pressed={currentPriority === "secondary"}
            disabled={busy}
            onClick={() => void setTier("secondary")}
          >
            ◇ Secundaria
          </button>
          <button
            type="button"
            data-tier-pill="seed"
            aria-pressed={currentPriority === "seed"}
            disabled={busy}
            onClick={() => void setTier("seed")}
          >
            Semilla
          </button>
          {currentPriority !== "seed" && (
            <button
              type="button"
              data-tier-pill="clips"
              aria-pressed={item.status === "filmed"}
              disabled={busy}
              onClick={() => void toggleFilmedClips()}
              title="Marca si ya tienes clips o B-roll grabado para esta idea"
            >
              📹 Clips
            </button>
          )}
        </div>

        {/* Barra interactiva de 5 etapas dentro del Post-it para ver dónde va o cambiar etapa en 1 clic */}
        <div className="postit-stage-bar" role="group" aria-label="Etapa actual de la pieza">
          {(
            [
              ["idea", "1. Semilla"],
              ["premise", "2. 3 Caminos"],
              ["script", "3. Guion"],
              ["rundown", "4. Escaleta"],
              ["edit", "5. Edición / Kit"],
            ] as const
          ).map(([stId, stLabel]) => (
            <button
              type="button"
              key={stId}
              aria-pressed={item.stage === stId}
              disabled={busy}
              onClick={() => void act({ action: "update-idea", topic, id: item.id, stage: stId }, "stay").then((ok) => ok && onChanged())}
            >
              {stLabel}
            </button>
          ))}
        </div>

        {/* Entregas reales del equipo conectadas directamente a este Post-it */}
        {item.deliverables && item.deliverables.length > 0 && (
          <div className="postit-deliverables-bar" aria-label="Entregas del equipo para esta pieza">
            <span>Entregas listas:</span>
            {item.deliverables.map((d) => (
              <button
                key={`${d.topic}:${d.path}`}
                type="button"
                className="postit-doc-btn"
                onClick={() => {
                  playClick();
                  onClose();
                  onOpenView({
                    at: "page",
                    title: `${d.label} · ${item.title}`,
                    query: { name: "note", topic: d.topic, path: d.path },
                  });
                }}
              >
                <FileText size={13} aria-hidden />
                Leer {d.label}
              </button>
            ))}
          </div>
        )}

        {/* Nota actual limpia (o botón de empujón de 2 líneas si aún está en blanco) */}
        {existing ? (
          <div className="postit-clean-note">
            <p>{existing}</p>
          </div>
        ) : (
          <div className="postit-nudge-empty">
            <span>Esta semilla aún está en blanco.</span>
            <button type="button" disabled={busy} onClick={() => void giveNudgeNow()}>
              <Sparkles size={13} aria-hidden />
              {busy ? "Pensando..." : "Dar empujón (2 líneas · ~$0.0003)"}
            </button>
          </div>
        )}

        {hasQuestions && (
          <div className="postit-q-strip">
            {item.questions!.map((q, i) => (
              <p key={i}>🧠 {q}</p>
            ))}
          </div>
        )}

        {/* Un solo campo limpio y amplio para hablar o escribir */}
        <div className="postit-voice-box">
          <div className="context-free-top">
            <span>Agregar nota o contexto (opcional)</span>
            <MicButton
              label="Hablar"
              onText={(spoken) => setVoiceDraft((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
            />
          </div>

          <textarea
            rows={4}
            placeholder="Habla tranquilo o escribe aquí lo que quieras sumar..."
            value={voiceDraft}
            onChange={(e) => setVoiceDraft(e.target.value)}
          />

          <div className="postit-voice-sub">
            <details className="mini-guide-fold">
              <summary>💡 ¿No sabes qué contar? Ver 3 ideas guía</summary>
              <ul>
                {VOICE_CONTEXT_GUIDES.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </details>

            {voiceDraft.trim() && (
              <button type="button" className="save-ctx-btn" disabled={busy} onClick={() => void saveContextOnly()}>
                <Check size={14} aria-hidden />
                Guardar nota
              </button>
            )}
          </div>
        </div>

        {/* Acciones principales claras sin saturar */}
        <div className="postit-main-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => void runPrimaryAction()}>
            <Play size={14} aria-hidden />
            {stepInfo.cta}
          </button>

          {item.stage === "idea" && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onOpenView({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "questions" })}
                title="Solo entra el Showrunner (~$0.05–$0.12) a hacerte 3–5 preguntas para centrar qué quieres contar"
              >
                <Brain size={14} aria-hidden />
                Modo psicólogo
              </button>
              {!isBlank && (
                <button type="button" disabled={busy} onClick={() => void giveNudgeNow()} title="Genera un mini-enfoque corto de 2 líneas (~$0.001)">
                  <Sparkles size={13} aria-hidden />
                  Empujón rápido
                </button>
              )}
            </>
          )}
        </div>

        <CoverSketchBox
          topic={topic}
          item={item}
          onChanged={onChanged}
          onOpenKeys={() => onOpenView({ at: "keys" })}
        />

        <footer className="postit-modal-foot">
          <button type="button" onClick={() => onOpenView({ at: "idea-bank", ideaId: item.id })}>
            <SlidersHorizontal size={13} aria-hidden />
            Fechas y pilares
          </button>
          <button type="button" className="danger-lite" disabled={busy} onClick={() => onMove("discarded")}>
            <Trash2 size={13} aria-hidden />
            Descartar
          </button>
        </footer>
      </article>
    </div>
  );
}

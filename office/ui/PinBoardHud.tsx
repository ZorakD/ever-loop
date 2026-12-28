import {
  Brain,
  Check,
  Clock,
  Crown,
  Film,
  Flame,
  HelpCircle,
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
} from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import type { ContentStage, ContentStatus, StudioItem } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, nameOf, useLoaded } from "./bits.tsx";
import { VOICE_CONTEXT_GUIDES } from "./builds.tsx";
import { useOffice, type View } from "./context.ts";
import { MicButton } from "./Mic.tsx";
import { playClick } from "./sound.ts";

export interface PinBoardHudProps {
  topic: string;
  onZoomOut(): void;
  onOpenView(view: View): void;
}

type DropZone = "top-main" | "pipeline" | "filmed" | "seed" | "discarded";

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

function sortByTrajectory(list: StudioItem[]): StudioItem[] {
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => (b.item.touchedAt ?? 0) - (a.item.touchedAt ?? 0) || a.idx - b.idx)
    .map((x) => x.item);
}

function postItPaperKind(item: StudioItem, isTopMain: boolean): string {
  if (isTopMain) return "gold";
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

function nextStepSummary(item: StudioItem): { step: string; cta: string; mode: "paths" | "questions" | "filmed" } {
  const hasCtx = cleanNote(item.note).length >= 40 && !(item.questions && item.questions.length > 0);
  if (item.stage === "idea") {
    if (!hasCtx) {
      return {
        step: item.questions?.length
          ? `Paso 1/5 · Responde las ${item.questions.length} preguntas del Showrunner abajo (por voz o texto).`
          : "Paso 1/5 · Cuéntale abajo 30 seg de contexto real por voz, o lanza ya los 3 caminos.",
        cta: "Pedir 3 caminos (Fase 1)",
        mode: "paths",
      };
    }
    return {
      step: "Paso 2/5 · Ya tiene tu contexto real. Pide los 3 caminos narrativos con ganchos.",
      cta: "Pedir 3 caminos (Fase 1)",
      mode: "paths",
    };
  }
  if (item.stage === "premise") {
    return {
      step: "Paso 3/5 · Elige tu camino favorito y lanza la Fase 2 (Guion + 3 ganchos + ideas de portada).",
      cta: "Pasar a Guion (Fase 2)",
      mode: "paths",
    };
  }
  if (item.stage === "script") {
    return {
      step: "Paso 4/5 · Valida el guion y genera la Escaleta técnica A/V a 2 columnas.",
      cta: "Armar Escaleta A/V (Fase 3)",
      mode: "paths",
    };
  }
  if (item.stage === "rundown" && item.status !== "filmed") {
    return {
      step: "Paso 4/5 · Tu turno de grabar el video (y foto de portada). Luego márcala como Grabada.",
      cta: "Marcar como Grabada ✓",
      mode: "filmed",
    };
  }
  return {
    step: "Paso 5/5 · Genera tu Kit de publicación final + 3 recomendaciones de Thumbnail/Portada.",
    cta: "Generar Kit + Portada",
    mode: "paths",
  };
}

export function PinBoardHud({ topic, onZoomOut, onOpenView }: PinBoardHudProps) {
  const { act, busy } = useOffice();
  const board = useLoaded(() => readList("studio", { topic }), `pinboard ${topic}`);
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickChannel, setQuickChannel] = useState<string>(topic);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overZone, setOverZone] = useState<DropZone | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");

  const addQuickPostIt = async (toFocus: boolean) => {
    const t = quickTitle.trim();
    if (t.length < 2) return;
    const channels = quickChannel === "all" ? [] : quickChannel === "both" ? ["oiga-esto", "zorak-d"] : [quickChannel];
    if (await act({ action: "add-idea", topic, title: t, note: "", group: "", channels, toPipeline: toFocus }, "stay")) {
      setQuickTitle("");
      board.again();
    }
  };

  const moveIdea = async (id: string, zone: DropZone) => {
    setDraggingId(null);
    setOverZone(null);
    let patch: { status: ContentStatus; promoteFirst?: boolean; discardReason?: string };
    if (zone === "top-main") {
      patch = { status: "pipeline", promoteFirst: true };
    } else if (zone === "pipeline") {
      patch = { status: "pipeline" };
    } else if (zone === "filmed") {
      patch = { status: "filmed" };
    } else if (zone === "seed") {
      patch = { status: "seed" };
    } else {
      patch = { status: "discarded", discardReason: "Descartada en el Muro de Post-its" };
    }
    if (await act({ action: "update-idea", topic, id, ...patch }, "stay")) {
      if (zone === "discarded" && selectedId === id) setSelectedId(null);
      board.again();
    }
  };

  const onDragStart = (e: DragEvent<HTMLElement>, id: string) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
    setDraggingId(id);
  };

  const onDragEnd = () => {
    setDraggingId(null);
    setOverZone(null);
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
      if (id) void moveIdea(id, zone);
    },
  });

  const runBatchPsychologist = (flaggedCount: number) => {
    const scopeHint =
      flaggedCount > 0
        ? `Prioriza especialmente las ${flaggedCount} semilla(s) marcadas con \`[pide preguntas]\` en /ideas/banco.md (y suma hasta completar 5-8 semillas crudas).`
        : `Examina por encima las 5-8 semillas más crudas o ambiguas de /ideas/banco.md que aún no tengan enfoque claro.`;
    const prompt = `SESIÓN DE ORGANIZACIÓN Y MODO PSICÓLOGO EN LOTE (ULTRA CORTA Y ECONÓMICA — PROHIBIDO DELEGAR A INVESTIGADOR, GUIONISTA O DIRECTOR CREATIVO): trabaja ÚNICAMENTE tú como Showrunner actuando como psicólogo editorial. ${scopeHint} Para cada una deja 1-2 hipótesis de ángulo en "reason" y de 2 a 4 preguntas concretas y fáciles de responder por voz en "questions" dentro de /ideas/curaduria.json (usando los (#id) exactos, sin borrar notas originales) y cierra la jornada de inmediato.`;
    onOpenView({ at: "start-on", topic, initialNote: prompt, suggestedUsd: 1 });
  };

  const runProfileBank = () => {
    const prompt = `Jornada de Perfilado del Banco y Sinergias (corta y barata, sin escribir guiones completos): lee /ideas/banco.md, convierte las semillas crudas en mini-premisas cortas sin borrar la nota original, sugiere 7 Pilares, agrega preguntas en "questions" si alguna es ambigua y propón sinergias en /ideas/curaduria.json.`;
    onOpenView({ at: "start-on", topic, initialNote: prompt });
  };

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
      <section className="pinboard-cork" aria-label="Muro interactivo de Post-its">
        <header className="pinboard-head">
          <div className="pinboard-title">
            <span className="pinboard-kicker">Muro de Post-its · Arrastra para priorizar, posponer o descartar</span>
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
          </div>

          <div className="pinboard-actions">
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

            <Loaded from={board}>
              {(data) => {
                const flagged = data.items.filter((i) => i.status !== "discarded" && i.status !== "published" && i.needsQuestions).length;
                return (
                  <>
                    <button
                      type="button"
                      className="pinboard-tool"
                      onClick={() => runBatchPsychologist(flagged)}
                      title="El Showrunner revisa tus semillas dudosas y te prepara preguntas afiladas (~$0.08–$0.20)"
                    >
                      <Brain size={14} aria-hidden />
                      Modo psicólogo{flagged > 0 ? ` (${flagged})` : ""}
                    </button>
                    <button type="button" className="pinboard-tool" onClick={runProfileBank} title="Perfilar semillas y buscar sinergias">
                      <Sparkles size={14} aria-hidden />
                      Perfilar
                    </button>
                  </>
                );
              }}
            </Loaded>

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

        {/* Barra rápida para pegar un nuevo post-it por voz o texto */}
        <form
          className="pinboard-quick"
          onSubmit={(e) => {
            e.preventDefault();
            void addQuickPostIt(false);
          }}
        >
          <input
            type="text"
            placeholder="Pegar nuevo post-it rápido (escribe o usa el micrófono)..."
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
            Pegar en Semillas
          </button>
          <button
            type="button"
            className="focus-btn"
            disabled={busy || quickTitle.trim().length < 2}
            onClick={() => void addQuickPostIt(true)}
          >
            <Flame size={14} aria-hidden />
            Pegar En foco #1
          </button>
        </form>

        <Loaded from={board}>
          {(data) => {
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

            const activeItems = data.items.filter(matches);
            const focusItems = sortByTrajectory(activeItems.filter((i) => i.status === "pipeline"));
            const filmedItems = sortByTrajectory(activeItems.filter((i) => i.status === "filmed"));
            const seedItems = sortByTrajectory(activeItems.filter((i) => i.status === "seed"));
            const selected = selectedId ? data.items.find((i) => i.id === selectedId) ?? null : null;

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
                  {/* COLUMNA 1: EN FOCO / MISIÓN PRINCIPAL */}
                  <section
                    className="pinboard-col"
                    data-col="focus"
                    data-over={overZone === "pipeline" || overZone === "top-main"}
                    {...zoneHandlers("pipeline")}
                  >
                    <header className="pinboard-col-head">
                      <span>
                        <Flame size={15} aria-hidden />
                        <b>En foco (Principales)</b>
                      </span>
                      <em>{focusItems.length}</em>
                    </header>
                    <p className="pinboard-col-tip">La #1 arriba es tu Misión Principal activa. Arrastra aquí la que quieras atacar hoy.</p>

                    <div
                      className="pinboard-top-slot"
                      data-over={overZone === "top-main"}
                      {...zoneHandlers("top-main")}
                    >
                      <Crown size={13} aria-hidden />
                      <span>Suelta aquí cualquier post-it para ponerlo de <b>Misión #1</b></span>
                    </div>

                    <div className="postit-stack">
                      {focusItems.length === 0 ? (
                        <div className="pinboard-empty">Arrastra una semilla aquí para empezar tu misión paso a paso.</div>
                      ) : (
                        focusItems.map((item, idx) => (
                          <PostItNote
                            key={item.id}
                            item={item}
                            isTopMain={idx === 0}
                            dragging={draggingId === item.id}
                            busy={busy}
                            onDragStart={(e) => onDragStart(e, item.id)}
                            onDragEnd={onDragEnd}
                            onOpen={() => {
                              playClick();
                              setVoiceDraft("");
                              setSelectedId(item.id);
                            }}
                            onMakeTop={idx > 0 ? () => void moveIdea(item.id, "top-main") : undefined}
                            onPostpone={() => void moveIdea(item.id, "seed")}
                            onDiscard={() => void moveIdea(item.id, "discarded")}
                          />
                        ))
                      )}
                    </div>
                  </section>

                  {/* COLUMNA 2: GRABADAS / EN EDICIÓN (SECUNDARIAS) */}
                  <section
                    className="pinboard-col"
                    data-col="filmed"
                    data-over={overZone === "filmed"}
                    {...zoneHandlers("filmed")}
                  >
                    <header className="pinboard-col-head">
                      <span>
                        <Film size={15} aria-hidden />
                        <b>Grabadas / En edición</b>
                      </span>
                      <em>{filmedItems.length}</em>
                    </header>
                    <p className="pinboard-col-tip">Piezas con material ya grabado listas para montar o sacar Kit de publicación.</p>

                    <div className="postit-stack">
                      {filmedItems.length === 0 ? (
                        <div className="pinboard-empty">Suelta aquí un post-it cuando ya hayas grabado su material.</div>
                      ) : (
                        filmedItems.map((item) => (
                          <PostItNote
                            key={item.id}
                            item={item}
                            isTopMain={false}
                            dragging={draggingId === item.id}
                            busy={busy}
                            onDragStart={(e) => onDragStart(e, item.id)}
                            onDragEnd={onDragEnd}
                            onOpen={() => {
                              playClick();
                              setVoiceDraft("");
                              setSelectedId(item.id);
                            }}
                            onMakeTop={() => void moveIdea(item.id, "top-main")}
                            onPostpone={() => void moveIdea(item.id, "seed")}
                            onDiscard={() => void moveIdea(item.id, "discarded")}
                          />
                        ))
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
                    <p className="pinboard-col-tip">Arrastra aquí cualquier misión que quieras posponer sin perder su contexto.</p>

                    <div className="postit-grid">
                      {seedItems.length === 0 ? (
                        <div className="pinboard-empty">No hay semillas con este filtro.</div>
                      ) : (
                        seedItems.map((item) => (
                          <PostItNote
                            key={item.id}
                            item={item}
                            isTopMain={false}
                            dragging={draggingId === item.id}
                            busy={busy}
                            onDragStart={(e) => onDragStart(e, item.id)}
                            onDragEnd={onDragEnd}
                            onOpen={() => {
                              playClick();
                              setVoiceDraft("");
                              setSelectedId(item.id);
                            }}
                            onMakeTop={() => void moveIdea(item.id, "top-main")}
                            onDiscard={() => void moveIdea(item.id, "discarded")}
                          />
                        ))
                      )}
                    </div>
                  </section>
                </div>

                {/* Bandeja inferior de zonas rápidas al arrastrar */}
                <footer className="pinboard-dropbar" data-dragging={draggingId !== null}>
                  <div className="drop-pill" data-zone="top" data-over={overZone === "top-main"} {...zoneHandlers("top-main")}>
                    <Crown size={15} aria-hidden />
                    <span>Soltar para fijar como <b>Misión #1</b></span>
                  </div>
                  <div className="drop-pill" data-zone="postpone" data-over={overZone === "seed"} {...zoneHandlers("seed")}>
                    <Clock size={15} aria-hidden />
                    <span>Soltar para <b>Posponer a Semillas</b></span>
                  </div>
                  <div className="drop-pill" data-zone="discard" data-over={overZone === "discarded"} {...zoneHandlers("discarded")}>
                    <Trash2 size={15} aria-hidden />
                    <span>Soltar para <b>Descartar</b></span>
                  </div>
                </footer>

                {/* Modal limpio de Post-it ampliado al hacer clic en uno */}
                {selected && (
                  <PostItInspector
                    topic={topic}
                    item={selected}
                    isTopMain={focusItems[0]?.id === selected.id}
                    voiceDraft={voiceDraft}
                    setVoiceDraft={setVoiceDraft}
                    busy={busy}
                    onClose={() => setSelectedId(null)}
                    onChanged={() => board.again()}
                    onOpenView={onOpenView}
                    onMove={(zone) => void moveIdea(selected.id, zone)}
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
  isTopMain,
  dragging,
  busy,
  onDragStart,
  onDragEnd,
  onOpen,
  onMakeTop,
  onPostpone,
  onDiscard,
}: {
  item: StudioItem;
  isTopMain: boolean;
  dragging: boolean;
  busy: boolean;
  onDragStart(e: DragEvent<HTMLElement>): void;
  onDragEnd(): void;
  onOpen(): void;
  onMakeTop?(): void;
  onPostpone?(): void;
  onDiscard(): void;
}) {
  const paper = postItPaperKind(item, isTopMain);
  const tilt = useMemo(() => tiltAngle(item.id), [item.id]);
  const noteText = cleanNote(item.note);
  const ch = item.channels ?? [];
  const chTag = ch.length >= 2 ? "Ambos" : ch[0] ? (CHANNEL_LABEL[ch[0]] ?? ch[0]) : "Por definir";
  const qCount = item.questions?.length ?? 0;

  return (
    <article
      className="postit-card"
      data-paper={paper}
      data-top={isTopMain}
      data-dragging={dragging}
      draggable={!busy}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      style={{ "--tilt": `${tilt}deg` } as React.CSSProperties}
    >
      <i className="postit-pin" aria-hidden />

      <div className="postit-top">
        <span className="postit-meta">
          {isTopMain && <em className="postit-crown">★ Misión #1</em>}
          <span className="postit-ch">{chTag}</span>
          <span className="postit-stage">{STAGE_SHORT[item.stage]}</span>
          {qCount > 0 && <span className="postit-q">🧠 {qCount}</span>}
          {!qCount && item.needsQuestions && <span className="postit-q">❓</span>}
        </span>

        <div className="postit-quick-btns" onClick={(e) => e.stopPropagation()}>
          {onMakeTop && (
            <button type="button" disabled={busy} title="Subir a Misión #1 Principal" onClick={onMakeTop}>
              ★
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
        <p>{noteText ? (noteText.length > 105 ? `${noteText.slice(0, 105)}…` : noteText) : "Sin contexto aún · clic para hablarle o avanzar"}</p>
      </button>
    </article>
  );
}

function PostItInspector({
  topic,
  item,
  isTopMain,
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
  isTopMain: boolean;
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
  const guides = hasQuestions ? item.questions! : VOICE_CONTEXT_GUIDES;

  const toggleChannel = async (chId: string) => {
    const cur = item.channels ?? [];
    const next = cur.includes(chId) ? cur.filter((x) => x !== chId) : [...cur, chId];
    if (await act({ action: "update-idea", topic, id: item.id, channels: next }, "stay")) onChanged();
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

  const runPrimaryAction = async () => {
    if (voiceDraft.trim()) await saveContextOnly();
    if (stepInfo.mode === "filmed") {
      if (await act({ action: "update-idea", topic, id: item.id, status: "filmed", stage: "edit", promoteFirst: true }, "stay")) {
        onChanged();
      }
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
              {isTopMain ? "★ Misión #1 Principal" : item.status === "pipeline" ? "En foco" : item.status === "filmed" ? "Grabada" : "Semilla"} ·{" "}
              {STAGE_SHORT[item.stage]}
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
        </div>

        {/* Paso guiado único ("Ahora te toca esto") */}
        <div className="postit-next-box">
          <p>{stepInfo.step}</p>
          <div className="postit-next-btns">
            <button type="button" className="primary" disabled={busy} onClick={() => void runPrimaryAction()}>
              <Play size={14} aria-hidden />
              {stepInfo.cta}
            </button>
            {item.stage === "idea" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onOpenView({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "questions" })}
                title="Solo entra el Showrunner (~$0.05–$0.12) a hacerte 3–5 preguntas para centrar qué quieres contar"
              >
                <Brain size={14} aria-hidden />
                Modo psicólogo (solo preguntas)
              </button>
            )}
          </div>
        </div>

        {existing && (
          <div className="context-saved-box">
            <small>Contexto ya acumulado en este post-it:</small>
            <p>{existing}</p>
          </div>
        )}

        <div className="postit-voice-box">
          <div className="context-guide" data-agent={hasQuestions}>
            <span>
              <HelpCircle size={13} aria-hidden />
              {hasQuestions ? "Preguntas del Showrunner para responder por voz:" : "Guía rápida para agregar una nota de voz ($0):"}
            </span>
            <ul>
              {guides.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          </div>

          <div className="context-free-top">
            <span>Agregar más contexto (se acumula sin borrar lo anterior)</span>
            <MicButton
              label="Hablar por voz"
              onText={(spoken) => setVoiceDraft((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
            />
          </div>

          <textarea
            rows={3}
            placeholder="Toca 'Hablar por voz' o escribe aquí hechos reales, detalles o ideas..."
            value={voiceDraft}
            onChange={(e) => setVoiceDraft(e.target.value)}
          />

          {voiceDraft.trim() && (
            <button type="button" className="save-ctx-btn" disabled={busy} onClick={() => void saveContextOnly()}>
              <Check size={14} aria-hidden />
              Guardar nota en este post-it (gratis)
            </button>
          )}
        </div>

        <footer className="postit-modal-foot">
          {!isTopMain && (
            <button type="button" disabled={busy} onClick={() => onMove("top-main")}>
              <Crown size={14} aria-hidden />
              Poner de Misión #1
            </button>
          )}
          {item.status !== "seed" && (
            <button type="button" disabled={busy} onClick={() => onMove("seed")}>
              <Pause size={14} aria-hidden />
              Posponer a Semillas
            </button>
          )}
          <button type="button" onClick={() => onOpenView({ at: "idea-bank", ideaId: item.id })}>
            <SlidersHorizontal size={14} aria-hidden />
            Pilares y fechas
          </button>
          <button type="button" className="danger-lite" disabled={busy} onClick={() => onMove("discarded")}>
            <Trash2 size={14} aria-hidden />
            Descartar
          </button>
        </footer>
      </article>
    </div>
  );
}

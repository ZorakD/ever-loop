import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  FileText,
  GripVertical,
  HelpCircle,
  MapPin,
  Pause,
  Play,
  Send,
  Sparkles,
  StickyNote,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { OfficeState, QuestLogEntry } from "../server/types.ts";
import type { Stage } from "../world/stage.ts";
import { nameOf, usd } from "./bits.tsx";
import { useOffice, type View } from "./context.ts";
import { useFlipContainer } from "./flip.ts";
import { MicButton } from "./Mic.tsx";
import { playClick, playQuestAdvance } from "./sound.ts";

export interface QuestHudProps {
  stage: Stage;
  state: OfficeState;
  onZoomPostIts(): void;
  onZoomBoard(): void;
  onOpenView(view: View): void;
}

type GuideTopicId = "now" | "focus" | "bible" | "costs" | "roadmap" | "tour" | "mobile" | "custom";

interface GuideReply {
  heading: string;
  paragraphs: string[];
  actions: Array<{ label: string; primary?: boolean; run(): void }>;
}

export function PoEQuestTracker({ state, onZoomPostIts, onZoomBoard, onOpenView }: QuestHudProps) {
  const { act, actOptimistic, busy } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const serverQuests = state.quests ?? [];
  const flip = useFlipContainer<HTMLUListElement>();
  const [optimisticQuests, setOptimisticQuests] = useState<QuestLogEntry[] | null>(null);
  const inFlightRef = useRef(0);
  const [draggingIdeaId, setDraggingIdeaId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ ideaId: string; pos: "before" | "after" } | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [quickCtx, setQuickCtx] = useState("");

  useEffect(() => {
    if (inFlightRef.current === 0) {
      setOptimisticQuests(null);
    }
  }, [state.quests]);

  const quests = optimisticQuests ?? serverQuests;

  useLayoutEffect(() => {
    flip.play();
  }, [quests, flip]);

  if (!quests.length) return null;

  const reorderQuestRow = async (ideaId: string, beforeIdeaId: string | null) => {
    setDraggingIdeaId(null);
    setDropTarget(null);
    const baseList = optimisticQuests ?? serverQuests;
    const activeRows = baseList.filter((q) => Boolean(q.ideaId));
    const tertiaryRows = baseList.filter((q) => !q.ideaId);
    const moving = activeRows.find((q) => q.ideaId === ideaId);
    if (!moving) return;

    const others = activeRows.filter((q) => q.ideaId !== ideaId);
    if (beforeIdeaId && beforeIdeaId !== ideaId) {
      const bIdx = others.findIndex((q) => q.ideaId === beforeIdeaId);
      if (bIdx >= 0) others.splice(bIdx, 0, moving);
      else others.push(moving);
    } else {
      others.push(moving);
    }

    const nextActive = others.map((q, idx) => ({
      ...q,
      isMostRecent: idx === 0 && others.length > 1,
    }));
    const nextAll = [...nextActive, ...tertiaryRows];

    flip.snapshot();
    setOptimisticQuests(nextAll);

    inFlightRef.current += 1;
    const ok = await actOptimistic({
      action: "reorder-idea",
      topic,
      id: ideaId,
      status: moving.status ?? "pipeline",
      beforeId: beforeIdeaId,
      unifiedActive: true,
    });
    inFlightRef.current = Math.max(0, inFlightRef.current - 1);

    if (!ok) {
      flip.snapshot();
      setOptimisticQuests(baseList);
    }
  };

  const toggleQuestTierFast = async (q: QuestLogEntry) => {
    if (!q.ideaId || (q.tier !== "main" && q.tier !== "secondary")) return;
    const nextPriority = q.tier === "main" ? "secondary" : "main";
    const baseList = optimisticQuests ?? serverQuests;
    setOptimisticQuests(
      baseList.map((row) =>
        row.id === q.id
          ? {
              ...row,
              tier: nextPriority,
              tierLabel: nextPriority === "main" ? "Principal" : "Secundaria",
            }
          : row,
      ),
    );
    inFlightRef.current += 1;
    const ok = await actOptimistic({
      action: "update-idea",
      topic,
      id: q.ideaId,
      priority: nextPriority,
    });
    inFlightRef.current = Math.max(0, inFlightRef.current - 1);
    if (!ok) setOptimisticQuests(baseList);
  };

  const runQuestCta = (q: QuestLogEntry) => {
    playClick();
    if (q.action === "open-postits") return onZoomPostIts();
    if (q.action === "open-pipeline") return onOpenView({ at: "pipeline" });
    if (q.action === "view-board") return onZoomBoard();
    if (q.action === "mark-filmed" && q.ideaId) {
      playQuestAdvance();
      void act({ action: "update-idea", topic, id: q.ideaId, status: "filmed", stage: "edit", promoteFirst: true }, "stay");
      return;
    }
    if (q.action === "mark-published" && q.ideaId) {
      playQuestAdvance();
      void act({ action: "update-idea", topic, id: q.ideaId, status: "published", stage: "published" }, "stay");
      return;
    }
    if (q.action === "questions" && q.ideaId) {
      onOpenView({ at: "start-on", topic, ideaId: q.ideaId, defaultMode: "questions" });
      return;
    }
    if (q.action === "context" && q.ideaId) {
      onOpenView({ at: "idea-bank", ideaId: q.ideaId });
      return;
    }
    if (q.ideaId) {
      onOpenView({ at: "start-on", topic, ideaId: q.ideaId, defaultMode: "paths" });
    }
  };

  const saveQuickContext = async (q: QuestLogEntry, andLaunch: boolean) => {
    if (!q.ideaId || !quickCtx.trim()) return;
    const text = quickCtx.trim();
    const ok = await act(
      {
        action: "update-idea",
        topic,
        id: q.ideaId,
        appendNote: text,
        needsQuestions: false,
        promoteFirst: true,
        ...(q.hasQuestions ? { questions: [] } : {}),
      },
      "stay",
    );
    if (ok) {
      setQuickCtx("");
      if (andLaunch) {
        onOpenView({ at: "start-on", topic, ideaId: q.ideaId, defaultMode: "paths" });
      }
    }
  };

  const activePieceTotal = quests.filter((x) => Boolean(x.ideaId)).length;

  return (
    <aside className="poe-tracker" data-collapsed={collapsed} aria-label="Rastreador de misiones">
      <header className="poe-head">
        <button
          type="button"
          className="poe-toggle"
          aria-expanded={!collapsed}
          onClick={() => (playClick(), setCollapsed((c) => !c))}
        >
          <span>Misiones · {nameOf(topic)}</span>
          {activePieceTotal > 0 && (
            <em className="poe-count-pill" title={`${activePieceTotal} misiones activas en curso`}>
              {activePieceTotal}
            </em>
          )}
          {collapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </button>
        {!collapsed && (
          <button
            type="button"
            className="poe-board-link"
            title="Abrir el Muro de Post-its para arrastrar, priorizar o posponer misiones"
            onClick={() => (playClick(), onZoomPostIts())}
          >
            <StickyNote size={12} aria-hidden />
            Post-its
          </button>
        )}
      </header>

      {!collapsed && (
        <ul ref={flip.ref} className="poe-list">
          {quests.map((q, idx) => {
            const open = expandedId === q.id;
            const canToggleTier = Boolean(q.ideaId && (q.tier === "main" || q.tier === "secondary"));
            const activePieceQuests = quests.filter((x) => Boolean(x.ideaId));
            const activeIdx = q.ideaId ? activePieceQuests.findIndex((x) => x.ideaId === q.ideaId) : -1;
            const dropPos = q.ideaId && dropTarget?.ideaId === q.ideaId ? dropTarget.pos : undefined;
            return (
              <li
                key={q.id}
                data-flip-id={q.id}
                className="poe-item"
                data-tier={q.tier}
                data-open={open}
                data-dragging={Boolean(q.ideaId && draggingIdeaId === q.ideaId)}
                data-drop={dropPos}
                onDragOver={
                  q.ideaId
                    ? (e: DragEvent<HTMLLIElement>) => {
                        if (!draggingIdeaId || draggingIdeaId === q.ideaId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        const rect = e.currentTarget.getBoundingClientRect();
                        const pos: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                        if (dropTarget?.ideaId !== q.ideaId || dropTarget?.pos !== pos) {
                          setDropTarget({ ideaId: q.ideaId!, pos });
                        }
                      }
                    : undefined
                }
                onDragLeave={
                  q.ideaId
                    ? (e: DragEvent<HTMLLIElement>) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTarget?.ideaId === q.ideaId) {
                          setDropTarget(null);
                        }
                      }
                    : undefined
                }
                onDrop={
                  q.ideaId
                    ? (e: DragEvent<HTMLLIElement>) => {
                        e.preventDefault();
                        const dragged = e.dataTransfer.getData("text/plain") || draggingIdeaId;
                        if (!dragged || dragged === q.ideaId) {
                          setDropTarget(null);
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        const pos: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                        const beforeIdeaId =
                          pos === "before"
                            ? q.ideaId!
                            : activePieceQuests[activeIdx + 1]?.ideaId ?? null;
                        void reorderQuestRow(dragged, beforeIdeaId);
                      }
                    : undefined
                }
              >
                <div
                  className="poe-row-wrap"
                  draggable={Boolean(q.ideaId)}
                  onDragStart={
                    q.ideaId
                      ? (e: DragEvent<HTMLDivElement>) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", q.ideaId!);
                          setDraggingIdeaId(q.ideaId!);
                        }
                      : undefined
                  }
                  onDragEnd={() => {
                    setDraggingIdeaId(null);
                    setDropTarget(null);
                  }}
                >
                  {canToggleTier ? (
                    <button
                      type="button"
                      className="poe-glyph-btn"
                      disabled={busy}
                      title={
                        q.tier === "main"
                          ? "Misión Principal (dorada) · Clic para cambiar a Secundaria (azul)"
                          : "Misión Secundaria (azul) · Clic para marcar como Principal (dorada)"
                      }
                      aria-label={q.tier === "main" ? "Cambiar a Misión Secundaria" : "Marcar como Misión Principal"}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (q.tier !== "main") playQuestAdvance();
                        else playClick();
                        void toggleQuestTierFast(q);
                      }}
                    >
                      {q.tier === "main" ? "◆" : "◇"}
                    </button>
                  ) : (
                    <i className="poe-glyph" aria-hidden>
                      {q.tier === "main" ? "◆" : q.tier === "secondary" ? "◇" : "•"}
                    </i>
                  )}

                  <button
                    type="button"
                    className="poe-row"
                    aria-expanded={open}
                    title={q.ideaId ? "Clic para desplegar o arrastra para cambiar el orden" : undefined}
                    onClick={() => {
                      playClick();
                      setQuickCtx("");
                      setExpandedId(open ? null : q.id);
                    }}
                  >
                    <div className="poe-copy">
                      <div className="poe-title-line">
                        <b>{q.title}</b>
                        {q.deliverables && q.deliverables.length > 0 && (
                          <em className="poe-ready-pill">
                            ✓ {q.deliverables[0]!.label}
                          </em>
                        )}
                        {q.isMostRecent && q.tier === "secondary" && <em className="poe-recent">Reciente</em>}
                        {q.overdueLabel && <em className="poe-overdue">{q.overdueLabel}</em>}
                      </div>
                      <small>{q.objective}</small>
                      {!open && q.totalSteps > 0 && (
                        <div className="poe-inline-track" aria-hidden>
                          {Array.from({ length: q.totalSteps }, (_, stepIdx) => {
                            const s = stepIdx + 1;
                            return <i key={s} data-done={s < q.stepNum} data-now={s === q.stepNum} />;
                          })}
                        </div>
                      )}
                    </div>
                    {q.ideaId && (
                      <span className="poe-drag-grip" aria-hidden title="Arrastra para cambiar de orden">
                        <GripVertical size={12} />
                      </span>
                    )}
                  </button>
                </div>

                {open && (
                  <div className="poe-drawer">
                    <div className="poe-drawer-meta">
                      <span className="poe-tier-tag" data-tier={q.tier}>
                        Misión {q.tierLabel}
                      </span>
                      <span className="poe-cost-tag">{q.costTag}</span>
                    </div>

                    {q.totalSteps > 0 && (
                      <div className="poe-steps-dots" aria-label={`Paso ${q.stepNum} de ${q.totalSteps}`}>
                        {Array.from({ length: q.totalSteps }, (_, idx) => {
                          const s = idx + 1;
                          return <i key={s} data-done={s < q.stepNum} data-now={s === q.stepNum} />;
                        })}
                        <small>
                          Paso {q.stepNum} de {q.totalSteps}
                        </small>
                      </div>
                    )}

                    <p className="poe-guide">{q.guide}</p>

                    {q.deliverables && q.deliverables.length > 0 && (
                      <div className="poe-deliverables" aria-label="Entregas listas para leer">
                        {q.deliverables.map((d) => (
                          <button
                            key={`${d.topic}:${d.path}`}
                            type="button"
                            className="poe-doc-pill"
                            onClick={() => (
                              playClick(),
                              onOpenView({
                                at: "page",
                                title: `${d.label} · ${q.title}`,
                                query: { name: "note", topic: d.topic, path: d.path },
                              })
                            )}
                          >
                            <FileText size={12} aria-hidden />
                            Leer {d.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Si el paso actual es dar contexto, puedes hablarle directo aquí mismo sin abrir paneles grandes */}
                    {q.action === "context" && q.ideaId && (
                      <div className="poe-inline-ctx">
                        <div className="poe-inline-ctx-head">
                          <span>Nota rápida de contexto (gratis):</span>
                          <MicButton
                            compact
                            label="Hablar contexto"
                            onText={(spoken) => setQuickCtx((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                          />
                        </div>
                        <textarea
                          rows={2}
                          placeholder="Habla o escribe qué pasó realmente..."
                          value={quickCtx}
                          onChange={(e) => setQuickCtx(e.target.value)}
                        />
                        {quickCtx.trim() && (
                          <div className="poe-inline-ctx-btns">
                            <button type="button" className="primary-mini" disabled={busy} onClick={() => void saveQuickContext(q, false)}>
                              <Check size={12} aria-hidden />
                              Guardar contexto
                            </button>
                            <button type="button" disabled={busy} onClick={() => void saveQuickContext(q, true)}>
                              Guardar y pedir 3 caminos →
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="poe-actions">
                      <button type="button" className="poe-cta" disabled={busy} onClick={() => runQuestCta(q)}>
                        <Play size={12} aria-hidden />
                        {q.cta}
                      </button>

                      {q.stage === "idea" && q.ideaId && (
                        <button
                          type="button"
                          className="poe-sub-btn"
                          disabled={busy}
                          title="Solo entra el Showrunner (~$0.05–$0.12) a hacerte preguntas para destrabar el enfoque"
                          onClick={() => onOpenView({ at: "start-on", topic, ideaId: q.ideaId, defaultMode: "questions" })}
                        >
                          <Brain size={12} aria-hidden />
                          Modo psicólogo
                        </button>
                      )}

                      {q.stage === "premise" && (
                        <button type="button" className="poe-sub-btn" onClick={() => (playClick(), onZoomBoard())}>
                          Ver en Tablero 3D
                        </button>
                      )}
                    </div>

                    {q.ideaId && (
                      <div className="poe-mini-bar">
                        <button
                          type="button"
                          disabled={busy}
                          title={
                            q.tier === "main"
                              ? "Pasar a Misión Secundaria (azul) para trabajar después"
                              : "Sumar a tus Misiones Principales (doradas)"
                          }
                          onClick={() => (playClick(), void toggleQuestTierFast(q))}
                        >
                          {q.tier === "main" ? "◇ Hacer Secundaria" : "◆ Hacer Principal"}
                        </button>
                        {idx > 0 && q.ideaId && (
                          <button
                            type="button"
                            disabled={busy}
                            title="Subir al primer lugar de la lista sin cambiar su color"
                            onClick={() => {
                              playClick();
                              const firstIdeaId = quests.find((x) => Boolean(x.ideaId))?.ideaId ?? null;
                              void reorderQuestRow(q.ideaId!, firstIdeaId);
                            }}
                          >
                            <ArrowUp size={11} aria-hidden />
                            Subir 1.ª
                          </button>
                        )}
                        {q.status !== "seed" && (
                          <button
                            type="button"
                            disabled={busy}
                            title="Sacar de tus misiones activas y guardar en Semillas"
                            onClick={() => {
                              setExpandedId(null);
                              void act({ action: "update-idea", topic, id: q.ideaId!, status: "seed" }, "stay");
                            }}
                          >
                            <Pause size={11} aria-hidden />
                            Posponer
                          </button>
                        )}
                        <button type="button" onClick={() => onOpenView({ at: "idea-bank", ideaId: q.ideaId })}>
                          Ficha
                        </button>
                        <button type="button" onClick={() => setExpandedId(null)}>
                          Cerrar
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Mini Asistente NPC Guía Local ($0 siempre · 100% local · consciente de tu estudio)

const PRESET_QUESTIONS: ReadonlyArray<{ id: Exclude<GuideTopicId, "custom">; label: string }> = [
  { id: "now", label: "🧭 Estoy perdido, ¿qué sigue?" },
  { id: "focus", label: "🎯 Cambiar misión en foco" },
  { id: "bible", label: "🧬 Mi Biblia personal viva" },
  { id: "costs", label: "💰 ¿Qué es gratis y qué cuesta?" },
  { id: "roadmap", label: "🗺️ Los 5 pasos de un video" },
  { id: "tour", label: "🧱 ¿Qué hace cada objeto 3D?" },
  { id: "mobile", label: "📱 Avanzar desde el celular" },
];

export interface StudioGuideProps extends QuestHudProps {
  open?: boolean;
  onOpenChange?(open: boolean): void;
  hideTrigger?: boolean;
  hasRightPanel?: boolean;
  currentScreen?: { where: string; doing: string };
}

export function StudioGuideNpc({
  stage,
  state,
  onZoomPostIts,
  onZoomBoard,
  onOpenView,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  hasRightPanel = false,
  currentScreen,
}: StudioGuideProps) {
  const { act, busy } = useOffice();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const val = typeof next === "function" ? next(open) : next;
    setInternalOpen(val);
    onOpenChange?.(val);
  };
  const [picked, setPicked] = useState<GuideTopicId>("now");
  const [askedText, setAskedText] = useState("");
  const [customQuery, setCustomQuery] = useState("");

  const topic = state.topic?.name ?? "oiga-esto";
  const quests = state.quests ?? [];
  const mainQuest = quests.find((q) => q.tier === "main") ?? quests[0] ?? null;
  const secondaryQuests = quests.filter((q) => q.tier === "secondary");
  const running = Boolean(state.session?.running);
  const hasBoardNews = stage.news.told.length > 0;
  const stats = state.questStats ?? { seeds: 0, rawSeeds: 0, inFocus: 0, filmed: 0 };

  // Tecla rápida '?' o 'h' abre/cierra al NPC Guía local cuando no estás escribiendo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "?" || e.key === "h" || e.key === "H") {
        e.preventDefault();
        playClick();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const reply = useMemo<GuideReply>(() => {
    const buildTopicReply = (kind: Exclude<GuideTopicId, "custom">): GuideReply => {
      if (kind === "now") {
        if (running) {
          return {
            heading: "¡Tu equipo está trabajando en vivo ahora mismo!",
            paragraphs: [
              `Están corriendo una jornada en ${nameOf(topic)}. No tienes que hacer nada mientras trabajan, pero puedes mirar sus pantallas haciendo clic en cada escritorio o responderles abajo si te preguntan algo.`,
            ],
            actions: [
              { label: "Ver conversación del equipo", primary: true, run: () => onOpenView({ at: "updates" }) },
              { label: "Controlar tope o cerrar jornada", run: () => onOpenView({ at: "session" }) },
            ],
          };
        }

        if (!mainQuest || !mainQuest.ideaId) {
          return {
            heading: "Paso 0: Elige qué video quieres atacar hoy",
            paragraphs: [
              `Ahora mismo no tienes una misión principal fijada en ${nameOf(topic)}, pero tienes ${stats.seeds} semilla${stats.seeds === 1 ? "" : "s"} esperando.`,
              "Abre el Muro de Post-its (gratis, $0) y arrastra la idea que más ganas te dé hacer hoy a la columna «En foco».",
            ],
            actions: [
              { label: "📌 Ir al Muro de Post-its", primary: true, run: () => (setOpen(false), onZoomPostIts()) },
            ],
          };
        }

        return {
          heading: `Tu Misión #1 ahora: «${mainQuest.title}»`,
          paragraphs: [
            `${mainQuest.objective} (${mainQuest.costTag}).`,
            mainQuest.guide,
            "Si prefieres trabajar otra idea primero, cámbiala en 1 clic con «Cambiar misión en foco» aquí abajo o arrastrando post-its en la pared izquierda.",
          ],
          actions: [
            {
              label: mainQuest.cta,
              primary: true,
              run: () => {
                setOpen(false);
                if (mainQuest.action === "context") onOpenView({ at: "idea-bank", ideaId: mainQuest.ideaId });
                else if (mainQuest.action === "mark-filmed") {
                  void act({ action: "update-idea", topic, id: mainQuest.ideaId!, status: "filmed", stage: "edit", promoteFirst: true }, "stay");
                } else {
                  onOpenView({ at: "start-on", topic, ideaId: mainQuest.ideaId, defaultMode: "paths" });
                }
              },
            },
            ...(mainQuest.stage === "idea"
              ? [
                  {
                    label: "🧠 Modo psicólogo (solo preguntas)",
                    run: () => (setOpen(false), onOpenView({ at: "start-on", topic, ideaId: mainQuest.ideaId, defaultMode: "questions" })),
                  },
                ]
              : []),
            ...(hasBoardNews
              ? [
                  {
                    label: "📋 Ver lo último en el Tablero 3D",
                    run: () => (setOpen(false), onZoomBoard()),
                  },
                ]
              : []),
            { label: "📌 Abrir Muro de Post-its", run: () => (setOpen(false), onZoomPostIts()) },
          ],
        };
      }

      if (kind === "focus") {
        const promoteActions = secondaryQuests
          .filter((q) => Boolean(q.ideaId))
          .slice(0, 3)
          .map((q) => ({
            label: `★ Poner #1: ${q.title.length > 34 ? `${q.title.slice(0, 34)}…` : q.title}`,
            run: () => {
              void act({ action: "update-idea", topic, id: q.ideaId!, status: q.status === "seed" ? "pipeline" : q.status, promoteFirst: true }, "stay");
            },
          }));
        return {
          heading: "Tú mandas qué misión va de primera",
          paragraphs: [
            "Igual que en Path of Exile, la última misión que toques o trabajes sube automáticamente al puesto #1 arriba a la derecha.",
            "También puedes subir cualquiera a #1 aquí mismo, posponer la actual a Semillas (sin perder notas), o arrastrarlas libremente en el Muro de Post-its.",
          ],
          actions: [
            { label: "📌 Arrastrar en Muro de Post-its", primary: true, run: () => (setOpen(false), onZoomPostIts()) },
            ...promoteActions,
            ...(mainQuest?.ideaId
              ? [
                  {
                    label: `⏸ Posponer «${mainQuest.title.slice(0, 24)}…»`,
                    run: () => void act({ action: "update-idea", topic, id: mainQuest.ideaId!, status: "seed" }, "stay"),
                  },
                ]
              : []),
          ],
        };
      }

      if (kind === "bible") {
        return {
          heading: "Tu Biblia Personal Viva (/creator/perfil.md)",
          paragraphs: [
            "Guarda quién eres, dónde vives, tus hobbies (como pádel o gaming), tu gato Ori, tus viajes y tu forma natural de hablar.",
            "Se alimenta de dos formas: puedes dictarle cualquier recuerdo o actividad gratis ($0) desde aquí o desde tu celular, y además el Showrunner la retroalimenta solo cuando detecta datos nuevos en lo que dictas y la usa para sugerirte ejemplos reales cuando estás aterrizando una idea.",
          ],
          actions: [
            { label: "🧬 Abrir Mi Biblia Personal Viva", primary: true, run: () => (setOpen(false), onOpenView({ at: "creator-bible" })) },
          ],
        };
      }

      if (kind === "costs") {
        const left = state.money ? usd(Math.max(0, state.money.leftTodayUsd)) : "tu límite configurado";
        return {
          heading: `Todo lo local cuesta $0 · Disponible hoy: ${left}`,
          paragraphs: [
            "• Gratis ($0): hablar conmigo, mover post-its, grabar notas de voz de contexto, leer guiones/caminos, cambiar estética, agendar en Google Calendar y usar la app del celular.",
            "• Modo psicólogo (~$0.05–$0.12): solo entra el Showrunner a hacerte 3–5 preguntas para aterrizar una semilla dudosa.",
            "• Jornadas de producción: Fase 1 de 3 caminos (~$0.30–$0.80), Fase 2 de Guion (~$0.35–$0.80), Escaleta o Kit final (~$0.15–$0.45). Nada gasta un centavo sin pedirte confirmación antes.",
          ],
          actions: [
            { label: "Ver barras de gasto y topes", primary: true, run: () => (setOpen(false), onOpenView({ at: "costs" })) },
          ],
        };
      }

      if (kind === "roadmap") {
        const cur = mainQuest?.stepNum ?? 0;
        return {
          heading: "El mapa completo de cada video (5 pasos)",
          paragraphs: [
            `${cur === 1 ? "👉 " : ""}1. Contexto ($0): cuentas por voz qué pasó en la vida real (o pides preguntas en Modo psicólogo).`,
            `${cur === 2 ? "👉 " : ""}2. Tres caminos (Fase 1): el equipo investiga y te propone 3 ángulos con ganchos en el Tablero.`,
            `${cur === 3 ? "👉 " : ""}3. Guion (Fase 2): eliges el camino que más te guste y el Guionista escribe el borrador.`,
            `${cur === 4 ? "👉 " : ""}4. Escaleta y Grabación (Fase 3): sacas tabla A/V + B-roll, grabas (¡con foto de Thumbnail!) y marcas Grabada.`,
            `${cur === 5 ? "👉 " : ""}5. Kit + Portada (Fase 4): recibes 3 ideas de portada, títulos, capítulos 00:00 y captions listos para copiar.`,
          ],
          actions: mainQuest?.ideaId
            ? [{ label: `Ir al Paso ${mainQuest.stepNum || 1} de mi Misión #1`, primary: true, run: () => (setOpen(false), onOpenView({ at: "idea-bank", ideaId: mainQuest.ideaId })) }]
            : [{ label: "📌 Elegir misión en Post-its", primary: true, run: () => (setOpen(false), onZoomPostIts()) }],
        };
      }

      if (kind === "tour") {
        return {
          heading: "Mapa rápido de tu estudio 3D",
          paragraphs: [
            "• Pared izquierda (Corcho de Post-its): arrastra ideas entre En foco, Grabadas, Semillas y Descartar.",
            "• Pared del fondo (Tablero Split-Flap): acércate a leer anuncios y los 3 caminos del Showrunner.",
            "• Estantería derecha: abre todos tus guiones, premisas, kits y memorias guardadas.",
            "• Escritorios y agentes: clic en un agente para ajustar su modelo/esfuerzo; clic en su escritorio para ver su PC.",
          ],
          actions: [
            { label: "📌 Acercar a Post-its", primary: true, run: () => (setOpen(false), onZoomPostIts()) },
            { label: "📋 Acercar al Tablero", run: () => (setOpen(false), onZoomBoard()) },
            { label: "📚 Abrir Guiones y archivos", run: () => (setOpen(false), onOpenView({ at: "read" })) },
          ],
        };
      }

      return {
        heading: "Cómo avanzar en tiempos muertos desde tu Pixel",
        paragraphs: [
          "1. Abre EverLoop Studio en tu celular → pestaña «Contexto»: ahí ves tus semillas con las preguntas guía (o las del Showrunner) y puedes acumular varias notas de voz.",
          "2. Si una semilla está confusa, márcala con «Pedir preguntas al Showrunner». Cuando prendas el PC, corre «Modo psicólogo» en lote y las preguntas viajarán a tu celular.",
          "3. Si una semilla ya te convence, márcala «Avancemos con esta» y aparecerá En foco apenas sincronices.",
        ],
        actions: [
          {
            label: "📱 Sincronizar celular ahora",
            primary: true,
            run: () => void act({ action: "sync-mobile", topic }, "stay"),
          },
          { label: "🧠 Modo psicólogo en lote", run: () => (setOpen(false), onZoomPostIts()) },
        ],
      };
    };

    if (picked !== "custom") return buildTopicReply(picked);

    const q = customQuery.toLowerCase();
    if (/biblia|perfil|quien soy|qui[eé]n soy|p[aá]del|hobby|hobbies|personal|vida|recuerdo/.test(q)) return buildTopicReply("bible");
    if (/foco|primera|cambiar|posponer|post[- ]?it|arrastrar|pixel|orden|misi[oó]n/.test(q)) return buildTopicReply("focus");
    if (/cuesta|costo|plata|dinero|saldo|gasto|presupuesto|gratis|tope/.test(q)) return buildTopicReply("costs");
    if (/pasos|camino|flujo|guion|escaleta|kit|portada|thumbnail|fase/.test(q)) return buildTopicReply("roadmap");
    if (/celular|m[oó]vil|android|app|apk|voz|nota/.test(q)) return buildTopicReply("mobile");
    if (/tablero|objeto|escritorio|computador|3d|estanter[ií]a|ori|gato/.test(q)) return buildTopicReply("tour");
    if (/calendario|fecha|google|agenda|recordatorio/.test(q)) {
      return {
        heading: "Fechas, Agenda y Google Calendar aislado",
        paragraphs: [
          "Tus 4 hitos por video (Guion, Grabación, Edición y Publicación) viven en «Pipeline y calendario» y se sincronizan con tu calendario secundario «EverLoop · Contenidos» y con las alertas 5pm/7am de tu Pixel.",
        ],
        actions: [
          { label: "📅 Abrir Pipeline y calendario", primary: true, run: () => (setOpen(false), onOpenView({ at: "pipeline" })) },
          { label: "Ver conexión Google Calendar", run: () => (setOpen(false), onOpenView({ at: "gcal" })) },
        ],
      };
    }
    if (/leer|archivo|entreg|donde est[aá]|escribieron|brief|conversaci[oó]n/.test(q)) {
      return {
        heading: "Dónde leer lo que entregó tu equipo",
        paragraphs: [
          "Tienes dos lugares directos (gratis, $0): acércate al Tablero del estudio en la pared del fondo para ver los anuncios y caminos en modo videojuego, o abre «Guiones y archivos» (tecla 3 o clic en la estantería).",
        ],
        actions: [
          { label: "📋 Acercar al Tablero 3D", primary: true, run: () => (setOpen(false), onZoomBoard()) },
          { label: "📚 Abrir Guiones y archivos", run: () => (setOpen(false), onOpenView({ at: "read" })) },
        ],
      };
    }
    return buildTopicReply("now");
  }, [picked, customQuery, running, topic, mainQuest, secondaryQuests, stats.seeds, hasBoardNews, state.money, onOpenView, onZoomBoard, onZoomPostIts, act]);

  const submitQuestion = () => {
    const clean = askedText.trim();
    if (!clean) return;
    playClick();
    setCustomQuery(clean);
    setPicked("custom");
    setAskedText("");
  };

  return (
    <div className="npc-guide-root" data-panel-open={hasRightPanel}>
      {open && (
        <section className="npc-dialog" role="dialog" aria-label="Guía local del estudio">
          <header className="npc-head">
            <div className="npc-avatar-wrap">
              <span className="npc-badge-icon" aria-hidden>
                <Compass size={17} />
              </span>
              <div>
                <b>Guía del Estudio</b>
                <small>Asistente local · Gratis ($0) · Atajo: ?</small>
              </div>
            </div>
            <button type="button" className="plain" aria-label="Cerrar guía" onClick={() => (playClick(), setOpen(false))}>
              <X size={17} aria-hidden />
            </button>
          </header>

          {currentScreen && (
            <div className="npc-where-box">
              <small>📍 Dónde estás ahora mismo</small>
              <b>{currentScreen.where}</b>
              <p>{currentScreen.doing}</p>
            </div>
          )}

          <div className="npc-bubble">
            <h4>{reply.heading}</h4>
            {reply.paragraphs.map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
            {reply.actions.length > 0 && (
              <div className="npc-action-row">
                {reply.actions.map((a, idx) => (
                  <button
                    type="button"
                    key={idx}
                    className={a.primary ? "npc-act-primary" : "npc-act"}
                    disabled={busy}
                    onClick={a.run}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="npc-chips" role="group" aria-label="Preguntas frecuentes cuando estás perdido">
            {PRESET_QUESTIONS.map((q) => (
              <button
                type="button"
                key={q.id}
                aria-pressed={picked === q.id}
                onClick={() => (playClick(), setPicked(q.id))}
              >
                {q.label}
              </button>
            ))}
          </div>

          <form
            className="npc-ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              submitQuestion();
            }}
          >
            <input
              type="text"
              placeholder="Pregúntame en local (ej: ¿dónde leo el guion?)..."
              value={askedText}
              onChange={(e) => setAskedText(e.target.value)}
            />
            <MicButton
              compact
              label="Preguntar por voz al guía local"
              onText={(spoken) => {
                setCustomQuery(spoken);
                setPicked("custom");
              }}
            />
            <button type="submit" aria-label="Preguntar" disabled={!askedText.trim()}>
              <Send size={13} aria-hidden />
            </button>
          </form>
        </section>
      )}

      {!hideTrigger && (
        <button
          type="button"
          className="npc-trigger"
          data-open={open}
          aria-expanded={open}
          title="Tu guía local en $0: te dice qué paso sigue sin gastar saldo (Atajo: tecla ?)"
          onClick={() => (playClick(), setOpen((v) => !v))}
        >
          <Compass size={16} strokeWidth={2} aria-hidden />
          <span>{open ? "Cerrar guía" : "¿Qué sigue?"}</span>
        </button>
      )}
    </div>
  );
}

import { CalendarDays, ChevronLeft, ChevronRight, FileText, Lightbulb, MessageSquareReply, Minimize2, Play, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { BoardId } from "../world/designs.ts";
import type { Stage } from "../world/stage.ts";
import { readList, readPage } from "./api.ts";
import { clock, day, Loaded, nameOf, Portrait, Prose, useLoaded } from "./bits.tsx";
import { playClick } from "./sound.ts";

export interface BoardHudProps {
  stage: Stage;
  topic: string | undefined;
  running: boolean;
  timeZone: string;
  boardLook: BoardId;
  selectedId: string | null;
  dossierOpen: boolean;
  onDossierOpen(open: boolean): void;
  onSelectId(id: string | null): void;
  onBoardLook(look: BoardId): void;
  onZoomOut(): void;
  onReplyInComposer(): void;
  onStartWithNote(topic: string, note: string): void;
  onOpenPipeline(): void;
  onOpenIdeaBank(): void;
  onStartSession(): void;
  measureRef?: (el: HTMLElement | null) => void;
}

interface DeliverableTab {
  id: string;
  label: string;
  path: string;
}

function cleanHeadlinePaths(text: string): string {
  return text.replace(/\/mnt\/memory\/[a-z0-9_-]+\//gi, "/");
}

function stripDuplicateLead(fullText: string, headline: string): string {
  const cleaned = cleanHeadlinePaths(fullText).trim();
  const parts = cleaned.split(/\n{2,}/);
  const first = (parts[0] ?? "").trim().replace(/^\*\*(.+)\*\*$/, "$1").replace(/[:.]+$/, "");
  const head = cleanHeadlinePaths(headline).trim().replace(/[:.]+$/, "");
  if (parts.length > 1 && first.toLowerCase() === head.toLowerCase()) {
    return parts.slice(1).join("\n\n");
  }
  return cleaned;
}

function buildDeliverableTabs(files: Array<{ path: string; about: string }> | null): DeliverableTab[] {
  if (!files) return [];
  const tabs: DeliverableTab[] = [];
  const addMatching = (prefix: string, kind: string) => {
    const matches = files.filter((f) => f.path.startsWith(prefix)).toReversed();
    for (const f of matches.slice(0, 2)) {
      const slug = (f.path.split("/").pop() ?? f.path).replace(/\.(md|json)$/i, "").replaceAll("-", " ");
      const nice = slug.charAt(0).toUpperCase() + slug.slice(1);
      tabs.push({ id: f.path, label: `${kind}: ${nice}`, path: f.path });
    }
  };
  addMatching("/premises/", "Premisa");
  addMatching("/scripts/", "Guion");
  addMatching("/kits/", "Kit");
  addMatching("/research/", "Investigación");
  for (const j of files.filter((f) => f.path.startsWith("/journal/")).toReversed().slice(0, 1)) {
    tabs.push({ id: j.path, label: "Brief de la jornada", path: j.path });
  }
  return tabs.filter((t) => !t.path.endsWith("/index.md")).slice(0, 4);
}

export function BoardHud({
  stage,
  topic,
  running,
  timeZone,
  boardLook,
  selectedId,
  dossierOpen,
  onDossierOpen,
  onSelectId,
  onBoardLook,
  onZoomOut,
  onReplyInComposer,
  onStartWithNote,
  onOpenPipeline,
  onOpenIdeaBank,
  onStartSession,
  measureRef,
}: BoardHudProps) {
  const news = stage.news;
  const told = news.told;
  const activeIdx = useMemo(() => {
    if (!told.length) return -1;
    if (selectedId) {
      const found = told.findIndex((t) => t.id === selectedId);
      if (found >= 0) return found;
    }
    return told.length - 1;
  }, [told, selectedId]);

  const activeTold = activeIdx >= 0 ? told[activeIdx] : undefined;
  const activeFeed = useMemo(
    () => (activeTold ? stage.history.find((f) => f.id === activeTold.id) ?? stage.feed.find((f) => f.id === activeTold.id) : undefined),
    [stage, stage.version, activeTold],
  );

  const effectiveTopic = news.topic ?? topic;
  const notes = useLoaded(() => (effectiveTopic ? readList("notes", { topic: effectiveTopic }) : Promise.resolve([])), `board-notes ${effectiveTopic ?? "none"}`);
  const docTabs = useMemo(() => buildDeliverableTabs(notes.value), [notes.value]);
  const [activeTab, setActiveTab] = useState<string>("announcement");

  useEffect(() => {
    setActiveTab("announcement");
  }, [activeTold?.id]);

  // Videogame shortcut: press E or Enter while looking at the board to open the announcement/caminos dossier.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
      if ((e.key === "e" || e.key === "E") && activeTold && !dossierOpen) {
        e.preventDefault();
        playClick();
        onDossierOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTold, dossierOpen, onDossierOpen]);

  const stepAnnouncement = (delta: number) => {
    if (told.length < 2) return;
    playClick();
    const nextIdx = (activeIdx + delta + told.length) % told.length;
    onSelectId(told[nextIdx]!.id);
  };

  const openDocTab = (tabId: string) => {
    playClick();
    setActiveTab(tabId);
    onDossierOpen(true);
  };

  const primaryPremise = docTabs.find((t) => t.path.startsWith("/premises/") || t.path.startsWith("/scripts/") || t.path.startsWith("/kits/"));

  return (
    <>
      <section className="board-hud" ref={measureRef} aria-label="Controles interactivos del tablero">
        <header className="board-hud-top">
          <span className="board-hud-kicker">
            <i data-working={news.session !== null && news.ended === null} aria-hidden />
            Tablero de {effectiveTopic ? nameOf(effectiveTopic) : "EverLoop"}
            {told.length > 0 && <em>· Anuncio {activeIdx + 1} de {told.length}</em>}
          </span>

          <div className="board-hud-tools">
            {told.length > 1 && (
              <div className="board-stepper" role="group" aria-label="Cambiar anuncio en el tablero">
                <button type="button" title="Anuncio anterior en el tablero" aria-label="Anuncio anterior" onClick={() => stepAnnouncement(-1)}>
                  <ChevronLeft size={15} strokeWidth={2.2} aria-hidden />
                </button>
                <span>{activeIdx + 1}/{told.length}</span>
                <button type="button" title="Siguiente anuncio en el tablero" aria-label="Siguiente anuncio" onClick={() => stepAnnouncement(1)}>
                  <ChevronRight size={15} strokeWidth={2.2} aria-hidden />
                </button>
              </div>
            )}

            <div className="board-look-switch" role="radiogroup" aria-label="Estilo físico del tablero">
              <button type="button" aria-pressed={boardLook === "flaps"} onClick={() => (playClick(), onBoardLook("flaps"))}>
                Split-Flap
              </button>
              <button type="button" aria-pressed={boardLook === "screen"} onClick={() => (playClick(), onBoardLook("screen"))}>
                Pantalla
              </button>
            </div>

            <button type="button" className="board-tool-btn" onClick={onOpenPipeline}>
              <CalendarDays size={14} aria-hidden />
              Pipeline
            </button>

            <button type="button" className="board-tool-btn" title="También puedes hacer clic otra vez en el tablero 3D o pulsar Espacio" onClick={onZoomOut}>
              <Minimize2 size={14} aria-hidden />
              Alejar
            </button>
          </div>
        </header>

        {activeTold ? (
          <div className="board-hud-row">
            <button
              type="button"
              className="board-hud-main"
              onClick={() => openDocTab("announcement")}
            >
              <Portrait name="Manager" role="manager" size={40} />
              <div className="board-hud-copy">
                <small>
                  Showrunner · {day(activeTold.at, timeZone)}, {clock(activeTold.at, timeZone)}
                </small>
                <b>{cleanHeadlinePaths(activeTold.text)}</b>
              </div>
              <span className="board-hud-cta">
                <Sparkles size={14} aria-hidden />
                Ver caminos y detalle
                <kbd aria-hidden>E</kbd>
              </span>
            </button>

            {primaryPremise && (
              <button
                type="button"
                className="board-hud-doc"
                onClick={() => openDocTab(primaryPremise.id)}
                title={`Abrir ${primaryPremise.label}`}
              >
                <FileText size={15} aria-hidden />
                <span>{primaryPremise.label}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="board-hud-empty">
            <p>Todavía no hay anuncios publicados en el tablero de este canal.</p>
            <div className="buttons">
              <button type="button" className="primary" onClick={onOpenIdeaBank}>
                <Lightbulb size={15} aria-hidden />
                Elegir idea del Banco
              </button>
              <button type="button" onClick={onStartSession}>
                <Play size={14} aria-hidden />
                Iniciar jornada
              </button>
            </div>
          </div>
        )}
      </section>

      {dossierOpen && activeTold && (
        <div
          className="board-dossier-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              playClick();
              onDossierOpen(false);
            }
          }}
        >
          <article className="board-dossier" role="dialog" aria-label={activeTold.text}>
            <header className="board-dossier-head">
              <div className="board-dossier-tabs" role="tablist" aria-label="Documentos del anuncio">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "announcement"}
                  aria-pressed={activeTab === "announcement"}
                  onClick={() => (playClick(), setActiveTab("announcement"))}
                >
                  <Sparkles size={14} aria-hidden />
                  Anuncio y caminos
                </button>
                {docTabs.map((tab) => (
                  <button
                    type="button"
                    key={tab.id}
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    aria-pressed={activeTab === tab.id}
                    onClick={() => (playClick(), setActiveTab(tab.id))}
                  >
                    <FileText size={14} aria-hidden />
                    {tab.label}
                  </button>
                ))}
              </div>
              <button type="button" className="plain" aria-label="Cerrar detalle y volver al tablero" title="Volver al tablero (Esc)" onClick={() => (playClick(), onDossierOpen(false))}>
                <X size={19} strokeWidth={1.9} aria-hidden />
              </button>
            </header>

            <div className="board-dossier-body">
              {activeTab === "announcement" ? (
                <>
                  <div className="board-dossier-meta">
                    <Portrait name="Manager" role="manager" size={42} />
                    <div>
                      <b>Showrunner · {effectiveTopic ? nameOf(effectiveTopic) : "Estudio"}</b>
                      <small>{day(activeTold.at, timeZone)} a las {clock(activeTold.at, timeZone)}</small>
                    </div>
                  </div>
                  <h2 className="board-dossier-title">{cleanHeadlinePaths(activeTold.text)}</h2>
                  <Prose>{stripDuplicateLead(activeFeed?.text ?? activeTold.text, activeTold.text)}</Prose>
                </>
              ) : (
                effectiveTopic && <BoardNoteReader key={activeTab} topic={effectiveTopic} path={activeTab} />
              )}
            </div>

            <footer className="board-dossier-foot">
              {running ? (
                <button type="button" className="primary" onClick={onReplyInComposer}>
                  <MessageSquareReply size={15} aria-hidden />
                  Responder al Showrunner ahora
                </button>
              ) : (
                effectiveTopic && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      onStartWithNote(
                        effectiveTopic,
                        `Sobre "${cleanHeadlinePaths(activeTold.text)}": elijo el camino `,
                      )
                    }
                  >
                    <Play size={14} aria-hidden />
                    Elegir camino y continuar jornada
                  </button>
                )
              )}
              <button type="button" onClick={onOpenPipeline}>
                <CalendarDays size={14} aria-hidden />
                Ver fechas en Pipeline
              </button>
              <button type="button" onClick={() => (playClick(), onDossierOpen(false))}>
                Volver al tablero
              </button>
              <button type="button" onClick={onZoomOut}>
                <Minimize2 size={14} aria-hidden />
                Alejar al estudio
              </button>
            </footer>
          </article>
        </div>
      )}
    </>
  );
}

function BoardNoteReader({ topic, path }: { topic: string; path: string }) {
  const page = useLoaded(() => readPage({ name: "note", topic, path }), `${topic}:${path}`);
  return <Loaded from={page}>{(p) => (p.kind === "markdown" ? <Prose>{p.text}</Prose> : <pre tabIndex={0}>{p.text}</pre>)}</Loaded>;
}

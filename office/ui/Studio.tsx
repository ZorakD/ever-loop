import { ArrowLeft, Brain, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Flame, GitBranch, HelpCircle, Lightbulb, Play, Plus, QrCode, RefreshCw, Search, Smartphone, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ContentDates, ContentStage, ContentStatus, CurationProposal, PillarId, PillarState, StudioBoard, StudioItem } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, nameOf, useLoaded } from "./bits.tsx";
import { VOICE_CONTEXT_GUIDES } from "./builds.tsx";
import { useOffice } from "./context.ts";
import { CoverSketchBox } from "./CoverSketch.tsx";
import { Confirm, TextField } from "./forms.tsx";
import { MicButton } from "./Mic.tsx";
import { playClick, playQuestAdvance } from "./sound.ts";
import { SuggestionsBox } from "./SuggestionsBox.tsx";

/**
 * Banco de Ideas + Pipeline y Calendario de Contenidos (con 4 hitos de fecha
 * y meta de cadencia sincronizados con el Showrunner).
 */

const STAGES: Array<{ id: ContentStage; label: string; short: string }> = [
  { id: "idea", label: "Idea", short: "Idea" },
  { id: "premise", label: "Premisa (3 caminos)", short: "Premisa" },
  { id: "script", label: "Guion", short: "Guion" },
  { id: "rundown", label: "Escaleta", short: "Escaleta" },
  { id: "edit", label: "Edición", short: "Edición" },
  { id: "published", label: "Publicado", short: "Publicado" },
];

const STATUS_LABEL: Record<ContentStatus, string> = {
  seed: "Semilla",
  pipeline: "En pipeline",
  filmed: "Grabada",
  published: "Publicada",
  discarded: "Descartada",
};

const MILESTONES: Array<{ key: keyof ContentDates; label: string; color: string }> = [
  { key: "script", label: "Guion", color: "script" },
  { key: "shoot", label: "Grabación", color: "shoot" },
  { key: "edit", label: "Edición", color: "edit" },
  { key: "publish", label: "Publicación", color: "publish" },
];

const PILLARS: Array<{ id: PillarId; name: string; hint: string }> = [
  { id: "curiosity", name: "1. Crear curiosidad", hint: "Gancho o pregunta inicial que abre la duda" },
  { id: "tension", name: "2. Crear tensión", hint: "Conflicto, contraste o incógnita abierta" },
  { id: "zoom", name: "3. Hacer zoom en un momento específico", hint: "Escena o detalle híper-específico" },
  { id: "pace", name: "4. Cambiar el ritmo", hint: "Variación de energía, velocidad o plano" },
  { id: "unexpected", name: "5. Introducir algo inesperado", hint: "Giro o dato contraintuitivo" },
  { id: "personal", name: "6. Usar historias personales", hint: "Anécdota o experiencia real tuya" },
  { id: "takeaway", name: "7. Cerrar con un takeaway", hint: "Reflexión o aprendizaje honesto al final" },
  { id: "vocabulary", name: "8. Enseñar una palabra precisa (pasivamente)", hint: "Usarla y explicarla de pasada dentro del relato, sin sonar académico ni cerrar con 'la palabra del día'" },
];

const NEXT_PILLAR: Record<PillarState, PillarState> = { pending: "yes", yes: "skip", skip: "pending" };
const PILLAR_LABEL: Record<PillarState, string> = { pending: "Pendiente", yes: "Incluido", skip: "Omitido a propósito" };

const DEFAULT_GROUPS = ["Tecnología", "Psicología y curiosidades", "Viajes y crónicas", "Ciudad y vida urbana", "Stand-up / Cotidiano", "Gaming y cultura pop", "Ficción y narrativa", "Por clasificar"];
const CHANNEL_SHORT: Record<string, string> = { "oiga-esto": "Oiga esto", "zorak-d": "ZorakD" };

function channelBadge(channels?: string[]): { label: string; kind: string } {
  if (!channels || !channels.length) return { label: "Por definir", kind: "unassigned" };
  if (channels.length >= 2) return { label: "Ambos", kind: "both" };
  const id = channels[0]!;
  return { label: CHANNEL_SHORT[id] ?? id, kind: id };
}
const MONTHS_ES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DAYS_ES = ["L", "M", "X", "J", "V", "S", "D"];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  const month = MONTHS_ES[Number(m) - 1]?.slice(0, 3).toLowerCase() ?? m;
  return `${Number(d)} ${month}`;
}

const STAGE_GUIDE: Record<ContentStage, string> = {
  idea: "Etapa 1 · Semilla: graba tu nota de voz de contexto o usa Modo psicólogo (~$0.05–$0.12) si aún no la tienes clara; luego lanza Fase 1 (3 caminos · ~$0.30–$0.80).",
  premise: "Etapa 2 · Premisa: elige tu camino favorito en Guiones y archivos y pasa a Fase 2 (Guion + 3 ganchos + ideas de foto de portada · ~$0.35–$0.80).",
  script: "Etapa 3 · Guion: revisa el borrador con el Guionista y genera la Fase 3 (Escaleta técnica A/V + B-roll · ~$0.20–$0.45).",
  rundown: "Etapa 4 · Escaleta lista: hora de grabar (recuerda tomar la foto fija para el Thumbnail). También puedes ir generando el Kit de publicación.",
  edit: "Etapa 5 · Edición y empaque: montaje final + genera en 1 clic tu Kit de publicación (3 recomendaciones de Thumbnail/Portada, títulos, capítulos 00:00, descripción y captions separados IG/TikTok · ~$0.15–$0.35).",
  published: "Etapa 6 · ¡Misión completada! Video publicado.",
};

function nextActionLabel(stage: ContentStage): string {
  if (stage === "idea") return "Pedir 3 caminos (Fase 1)";
  if (stage === "premise") return "Pasar a Guion (Fase 2)";
  if (stage === "script" || stage === "rundown") return "Armar Escaleta (Fase 3)";
  if (stage === "edit") return "Generar Kit de publicación + Portada";
  return "Trabajar en jornada";
}

// ---------------------------------------------------------------------------
// Banco de Ideas (Panel ancho, captura rápida en 1 línea, buscador, 2 columnas colapsables + ficha limpia)

type BankFilter = "all" | ContentStatus;
type ChannelFilter = "all" | "unassigned" | string;

export function IdeaBank({ initialIdeaId }: { initialIdeaId?: string } = {}) {
  const { state, act, go, busy, zoomPostIts } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const board = useLoaded(() => readList("studio", { topic }), `studio ${topic}`);
  const [filter, setFilter] = useState<BankFilter>("all");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [query, setQuery] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickGroup, setQuickGroup] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialIdeaId ?? null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [compartment, setCompartment] = useState<"bank" | "suggestions">("bank");

  useEffect(() => {
    const onChanged = () => board.again();
    window.addEventListener("everloop:studio-changed", onChanged);
    return () => window.removeEventListener("everloop:studio-changed", onChanged);
  }, [board]);

  const quickAdd = async () => {
    const trimmed = quickTitle.trim();
    if (trimmed.length < 2) return;
    const cat = quickGroup.trim();
    const channels = channelFilter !== "all" && channelFilter !== "unassigned" ? [channelFilter] : [];
    if (await act({ action: "add-idea", topic, title: trimmed, note: "", group: cat, channels, toPipeline: false }, "stay")) {
      setQuickTitle("");
      setQuickGroup("");
      board.again();
      setTimeout(() => board.again(), 2400);
    }
  };

  const syncPhone = async () => {
    if (await act({ action: "sync-mobile", topic }, "stay")) board.again();
  };

  const profileBank = () => {
    go({ at: "start-on", topic, preset: "profile-bank", suggestedUsd: 2 });
  };

  const askPsychologistBatch = () => {
    go({ at: "start-on", topic, preset: "psychologist-batch", suggestedUsd: 1 });
  };

  const toggleGroup = (name: string) => {
    playClick();
    setCollapsed((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <div className="studio">
      <Loaded from={board}>
        {(data) => {
          const groupsAvailable = [...new Set([...DEFAULT_GROUPS, ...data.items.map((i) => i.group).filter(Boolean)])];
          const selected = selectedId ? data.items.find((i) => i.id === selectedId) ?? null : null;
          if (selected) {
            return (
              <IdeaDetail
                topic={topic}
                item={selected}
                groups={groupsAvailable}
                availableChannels={data.shared ? data.availableChannels : undefined}
                onBack={() => (playClick(), setSelectedId(null))}
                onChanged={() => {
                  board.again();
                }}
                onDeleted={() => {
                  setSelectedId(null);
                  board.again();
                }}
              />
            );
          }

          const q = query.trim().toLowerCase();
          const matchesChannel = (i: StudioItem) => {
            if (!data.shared || channelFilter === "all") return true;
            const ch = i.channels ?? [];
            if (channelFilter === "unassigned") return ch.length === 0;
            return ch.includes(channelFilter);
          };
          const matchesQuery = (i: StudioItem) => !q || i.title.toLowerCase().includes(q) || i.note.toLowerCase().includes(q) || i.group.toLowerCase().includes(q);
          const scoped = data.items.filter(matchesChannel);
          const counts = {
            all: scoped.filter((i) => i.status !== "discarded" && i.status !== "published").length,
            pipeline: scoped.filter((i) => i.status === "pipeline").length,
            filmed: scoped.filter((i) => i.status === "filmed").length,
            seed: scoped.filter((i) => i.status === "seed").length,
            published: scoped.filter((i) => i.status === "published").length,
            discarded: scoped.filter((i) => i.status === "discarded").length,
          };

          const visible = scoped.filter((i) => {
            if (!matchesQuery(i)) return false;
            if (filter === "all") return i.status !== "discarded" && i.status !== "published";
            return i.status === filter;
          });

          // En vista "Activas" sin búsqueda, destacar En Foco (pipeline) arriba y agrupar el resto por categoría.
          const spotlight = filter === "all" && !q ? visible.filter((i) => i.status === "pipeline") : [];
          const rest = filter === "all" && !q ? visible.filter((i) => i.status !== "pipeline") : visible;

          const grouped = new Map<string, StudioItem[]>();
          for (const item of rest) {
            const key = item.group || "Por clasificar";
            const list = grouped.get(key) ?? [];
            list.push(item);
            grouped.set(key, list);
          }

          const mobileHref = data.mobileAppUrl || data.mobileInboxUrl;
          const flaggedForQuestions = data.items.filter((i) => i.status !== "discarded" && i.status !== "published" && i.needsQuestions).length;
          const sugCount = data.suggestions?.length ?? 0;

          return (
            <>
              <div className="compartment-tabs panel-variant" role="tablist" aria-label="Secciones del banco de ideas">
                <button
                  type="button"
                  role="tab"
                  aria-selected={compartment === "bank"}
                  data-active={compartment === "bank"}
                  onClick={() => (playClick(), setCompartment("bank"))}
                >
                  📌 Mi banco de ideas ({counts.all})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={compartment === "suggestions"}
                  data-active={compartment === "suggestions"}
                  data-kind="suggestions"
                  onClick={() => (playClick(), setCompartment("suggestions"))}
                  title="Casilla separada de sugerencias basadas en tu Biblia personal y tus temas"
                >
                  <Lightbulb size={13} aria-hidden />
                  Sugerencias del equipo{sugCount > 0 ? ` (${sugCount})` : ""}
                </button>
              </div>

              {compartment === "suggestions" ? (
                <SuggestionsBox
                  topic={topic}
                  suggestions={data.suggestions ?? []}
                  variant="panel"
                  onChanged={() => board.again()}
                />
              ) : (
                <>
              {/* Captura rápida en 1 línea (autocategorización si dejas categoría vacía) */}
              <form
                className="quick-capture"
                onSubmit={(e) => {
                  e.preventDefault();
                  void quickAdd();
                }}
              >
                <input
                  type="text"
                  placeholder="Captura rápida: bota una idea o usa el micrófono..."
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  aria-label="Nueva idea rápida"
                />
                <MicButton compact label="Dictar idea rápida" onText={(spoken) => setQuickTitle((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))} />
                <input
                  type="text"
                  className="quick-cat"
                  list="studio-categories"
                  placeholder="Categoría (auto)"
                  value={quickGroup}
                  onChange={(e) => setQuickGroup(e.target.value)}
                  aria-label="Categoría automática u opcional"
                />
                <datalist id="studio-categories">
                  {groupsAvailable.map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
                <button type="submit" className="quick-add" disabled={busy || quickTitle.trim().length < 2}>
                  <Plus size={15} aria-hidden />
                  Agregar
                </button>
              </form>

              {/* Buscador + Sinergias + Sincronizar celular */}
              <div className="studio-toolbar">
                <div className="search-box">
                  <Search size={15} aria-hidden />
                  <input type="text" placeholder="Buscar ideas..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar ideas" />
                  {query && (
                    <button type="button" className="plain" aria-label="Limpiar búsqueda" onClick={() => setQuery("")}>
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </div>
                {zoomPostIts && (
                  <button type="button" onClick={zoomPostIts} title="Acercar la cámara al Muro 3D de Post-its arrastrables">
                    📌 Muro Post-its
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act({ action: "nudge-idea", topic }, "stay").then(board.again)}
                  title="Da un empujón corto de 2 líneas (~$0.0003 con Haiku) a tus semillas pendientes"
                >
                  <Sparkles size={15} aria-hidden />
                  Empujar semillas crudas
                </button>
                <button
                  type="button"
                  onClick={askPsychologistBatch}
                  title="Sesión ultra barata solo con el Showrunner: prepara preguntas afiladas para tus semillas dudosas y las envía a tu celular"
                >
                  <Brain size={15} aria-hidden />
                  Modo psicólogo{flaggedForQuestions > 0 ? ` (${flaggedForQuestions})` : ""}
                </button>
                <button type="button" onClick={profileBank} title="Pide al Showrunner perfilar tus ideas crudas, asignar canales y detectar sinergias">
                  <Sparkles size={15} aria-hidden />
                  Perfilar banco
                </button>
                <button type="button" disabled={busy} onClick={() => void syncPhone()} title="Importar ideas anotadas desde tu celular">
                  <RefreshCw size={14} aria-hidden />
                  Sincronizar celular
                </button>
                {data.mobileAppUrl ? (
                  <button type="button" disabled={busy} onClick={() => void act({ action: "open-mobile-qr" }, "stay")} title="Abre un QR en tu pantalla para conectar e instalar la app en tu celular">
                    <QrCode size={14} aria-hidden />
                    Conectar celular (QR)
                  </button>
                ) : (
                  mobileHref && (
                    <a className="mobile-link" href={mobileHref} target="_blank" rel="noreferrer noopener" title="Abrir captura rápida móvil">
                      <Smartphone size={14} aria-hidden />
                      Bandeja móvil
                    </a>
                  )
                )}
              </div>

              {/* Propuesta pendiente del Showrunner para aplicar en 1 clic */}
              {data.curation && (
                <CurationBanner
                  topic={topic}
                  proposal={data.curation}
                  onDone={() => {
                    board.again();
                  }}
                />
              )}

              {/* Filtro por canal (cuando el banco es compartido entre Oiga esto y ZorakD) */}
              {data.shared && data.availableChannels && (
                <div className="channel-pills" role="group" aria-label="Filtrar por canal">
                  <button type="button" data-channel="all" aria-pressed={channelFilter === "all"} onClick={() => (playClick(), setChannelFilter("all"))}>
                    Todos los canales
                  </button>
                  {data.availableChannels.map((ch) => (
                    <button type="button" key={ch.id} data-channel={ch.id} aria-pressed={channelFilter === ch.id} onClick={() => (playClick(), setChannelFilter(ch.id))}>
                      {ch.label}
                    </button>
                  ))}
                  <button type="button" data-channel="unassigned" aria-pressed={channelFilter === "unassigned"} onClick={() => (playClick(), setChannelFilter("unassigned"))}>
                    Por definir
                  </button>
                </div>
              )}

              {/* Filtros con color sutil por estado */}
              <div className="studio-pills" role="group" aria-label="Filtrar ideas">
                {([
                  ["all", `Activas (${counts.all})`],
                  ["pipeline", `En foco (${counts.pipeline})`],
                  ["filmed", `Grabadas (${counts.filmed})`],
                  ["seed", `Semillas (${counts.seed})`],
                  ["published", `Publicadas (${counts.published})`],
                  ["discarded", `Descartadas (${counts.discarded})`],
                ] as const).map(([key, label]) => (
                  <button type="button" key={key} data-filter={key} aria-pressed={filter === key} onClick={() => (playClick(), setFilter(key))}>
                    {label}
                  </button>
                ))}
              </div>

              {!visible.length ? (
                <p className="note">{q ? `No hay ideas que coincidan con "${query}".` : "No hay ideas en esta vista todavía."}</p>
              ) : (
                <div className="bank-sections">
                  {spotlight.length > 0 && (
                    <section className="bank-group" data-spotlight="true">
                      <div className="group-header">
                        <h3>
                          <Flame size={14} aria-hidden />
                          En foco ahora <span>{spotlight.length}</span>
                        </h3>
                      </div>
                      <div className="idea-grid">
                        {spotlight.map((item) => (
                          <IdeaTile key={item.id} item={item} shared={data.shared} spotlight onOpen={() => (playClick(), setSelectedId(item.id))} />
                        ))}
                      </div>
                    </section>
                  )}

                  {[...grouped.entries()].map(([groupName, list]) => {
                    const isClosed = Boolean(collapsed[groupName]) && !q;
                    return (
                      <section key={groupName} className="bank-group">
                        <button type="button" className="group-toggle" aria-expanded={!isClosed} onClick={() => toggleGroup(groupName)}>
                          <span>
                            {isClosed ? <ChevronRight size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
                            <b>{groupName}</b>
                            <small>{list.length}</small>
                          </span>
                        </button>
                        {!isClosed && (
                          <div className="idea-grid">
                            {list.map((item) => (
                              <IdeaTile key={item.id} item={item} shared={data.shared} onOpen={() => (playClick(), setSelectedId(item.id))} />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
                </>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

function CurationBanner({ topic, proposal, onDone }: { topic: string; proposal: CurationProposal; onDone(): void }) {
  const { act, busy } = useOffice();
  const [open, setOpen] = useState(false);

  const run = async (dismiss: boolean) => {
    if (await act({ action: "apply-curation", topic, dismiss }, "stay")) onDone();
  };

  return (
    <section className="curation-card">
      <div className="curation-head">
        <div>
          <span className="hud-kicker">
            <Sparkles size={14} aria-hidden />
            Curaduría del Showrunner · {proposal.generatedAt}
          </span>
          <p className="curation-summary">{proposal.summary || "El Showrunner perfiló ideas de tu banco y propuso sinergias listas para revisar."}</p>
          <small className="curation-stats">
            {proposal.updates.length} mini-premisa{proposal.updates.length === 1 ? "" : "s"}
            {proposal.branches?.length ? ` · ${proposal.branches.length} ramificaci${proposal.branches.length === 1 ? "ón" : "ones"}` : ""}
            {` · ${proposal.synergies.length} sinergia${proposal.synergies.length === 1 ? "" : "s"}`}
            {proposal.topPicks.length ? ` · Top ${proposal.topPicks.length}` : ""}
          </small>
        </div>
        <button type="button" onClick={() => (playClick(), setOpen((v) => !v))}>
          {open ? "Ocultar detalle" : "Ver detalle"}
        </button>
      </div>

      {open && (
        <div className="curation-detail">
          {proposal.topPicks.length > 0 && (
            <div>
              <h4>Top sugerido para atacar</h4>
              <ul>
                {proposal.topPicks.map((p, i) => {
                  const ch = channelBadge(p.channels);
                  return (
                    <li key={`${p.title}-${i}`}>
                      <b>{p.title}</b>{" "}
                      <span className="channel-tag" data-channel={ch.kind}>
                        {ch.label}
                      </span>
                      {p.why && <small> — {p.why}</small>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {proposal.updates.length > 0 && (
            <div>
              <h4>Tarjetas a perfilar (conserva tus notas originales)</h4>
              <ul>
                {proposal.updates.map((u, i) => {
                  const ch = u.channels?.length ? channelBadge(u.channels) : null;
                  return (
                    <li key={`${u.id ?? u.title}-${i}`}>
                      <b>{u.title}</b>
                      {u.group && <small> · {u.group}</small>}
                      {ch && (
                        <>
                          {" "}
                          <span className="channel-tag" data-channel={ch.kind}>
                            {ch.label}
                          </span>
                        </>
                      )}
                      {u.note && <p>{u.note}</p>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {proposal.branches?.length > 0 && (
            <div>
              <h4>Ramificaciones (1 semilla → varios videos)</h4>
              <ul>
                {proposal.branches.map((b, i) => {
                  const ch = channelBadge(b.channels);
                  return (
                    <li key={`${b.title}-${i}`}>
                      <b>{b.title}</b>{" "}
                      <span className="channel-tag" data-channel={ch.kind}>
                        {ch.label}
                      </span>
                      {b.note && <p>{b.note}</p>}
                      {b.reason && <small>{b.reason}</small>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {proposal.synergies.length > 0 && (
            <div>
              <h4>Sinergias nuevas propuestas</h4>
              <ul>
                {proposal.synergies.map((s, i) => {
                  const ch = channelBadge(s.channels);
                  return (
                    <li key={`${s.title}-${i}`}>
                      <b>{s.title}</b>{" "}
                      <span className="channel-tag" data-channel={ch.kind}>
                        {ch.label}
                      </span>
                      {s.note && <p>{s.note}</p>}
                      {s.reason && <small>{s.reason}</small>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="curation-actions">
        <button type="button" className="quick-add" disabled={busy} onClick={() => void run(false)}>
          <Check size={15} aria-hidden />
          Aplicar mejoras al banco
        </button>
        <button type="button" disabled={busy} onClick={() => void run(true)}>
          Descartar propuesta
        </button>
      </div>
    </section>
  );
}

function IdeaTile({ item, shared, spotlight, onOpen }: { item: StudioItem; shared?: boolean; spotlight?: boolean; onOpen(): void }) {
  const ch = shared ? channelBadge(item.channels) : null;
  const yesCount = PILLARS.filter((p) => item.pillars?.[p.id] === "yes").length;
  const qCount = item.questions?.length ?? 0;
  return (
    <button type="button" className="idea-tile" data-spotlight={Boolean(spotlight)} data-status={item.status} onClick={onOpen}>
      <div className="tile-top">
        <span className="tile-badges">
          <span className="studio-badge" data-stage={item.stage}>
            {STAGES.find((s) => s.id === item.stage)?.short}
          </span>
          {ch && (
            <span className="channel-tag" data-channel={ch.kind}>
              {ch.label}
            </span>
          )}
          {yesCount > 0 && <span className="pillar-mini">{yesCount}/{PILLARS.length}</span>}
          {qCount > 0 && <span className="question-mini">🧠 {qCount}</span>}
          {item.needsQuestions && qCount === 0 && <span className="question-mini">❓ Pide preg.</span>}
        </span>
        <small>{item.dates.publish ? `Pub. ${shortDate(item.dates.publish)}` : STATUS_LABEL[item.status]}</small>
      </div>
      <b>{item.title}</b>
      <p>{item.note || "Clic para agregar detalles, enfoque o fechas."}</p>
    </button>
  );
}

function IdeaDetail({
  topic,
  item,
  groups,
  availableChannels,
  onBack,
  onChanged,
  onDeleted,
}: {
  topic: string;
  item: StudioItem;
  groups: string[];
  availableChannels?: Array<{ id: string; label: string }>;
  onBack(): void;
  onChanged(): void;
  onDeleted(): void;
}) {
  const { act, go, busy } = useOffice();
  const [editing, setEditing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note);
  const [group, setGroup] = useState(item.group);
  const [reason, setReason] = useState("");
  const [dates, setDates] = useState<ContentDates>(item.dates);
  const hasAgentQuestions = Boolean(item.questions && item.questions.length > 0);
  const cleanNote = /^capturada desde el celular$/i.test(item.note.trim()) ? "" : item.note.trim();
  const needsLanding = hasAgentQuestions || Boolean(item.needsQuestions) || (item.stage === "idea" && cleanNote.length < 60 && item.status !== "discarded" && item.status !== "published");
  const [questionsOpen, setQuestionsOpen] = useState(() => needsLanding);
  const [voiceContext, setVoiceContext] = useState("");
  const [branching, setBranching] = useState(false);
  const [branchTitle, setBranchTitle] = useState("");
  const [branchNote, setBranchNote] = useState("");
  const [branchChannel, setBranchChannel] = useState<string>(() =>
    item.channels?.length === 1 && item.channels[0] === "oiga-esto" ? "zorak-d" : item.channels?.length === 1 && item.channels[0] === "zorak-d" ? "oiga-esto" : "zorak-d",
  );

  const activeQuestions = hasAgentQuestions ? item.questions! : VOICE_CONTEXT_GUIDES;

  const patch = async (data: Partial<StudioItem> & { appendNote?: string; touch?: boolean; promoteFirst?: boolean }) => {
    if (await act({ action: "update-idea", topic, id: item.id, ...data }, "stay")) onChanged();
  };

  const toggleChannel = (id: string) => {
    const current = item.channels ?? [];
    const next = current.includes(id) ? current.filter((c) => c !== id) : [...current, id];
    void patch({ channels: next });
  };

  const cyclePillar = (id: PillarId) => {
    playClick();
    const cur: PillarState = item.pillars?.[id] ?? "pending";
    void patch({ pillars: { ...(item.pillars ?? {}), [id]: NEXT_PILLAR[cur] } });
  };

  const saveVoiceContext = async (andLaunch = false) => {
    const added = voiceContext.trim();
    if (added) {
      await patch({
        appendNote: added,
        needsQuestions: false,
        ...(hasAgentQuestions ? { questions: [] } : {}),
      });
      setVoiceContext("");
    }
    if (andLaunch) {
      go({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "paths" });
    }
  };

  const createBranch = async () => {
    const t = branchTitle.trim();
    if (t.length < 2) return;
    const bNote = branchNote.trim()
      ? `${branchNote.trim()} (derivada de "${item.title}")`
      : `Semilla derivada de "${item.title}" para desarrollar con enfoque propio`;
    const targetChannels = branchChannel === "both" ? ["oiga-esto", "zorak-d"] : branchChannel ? [branchChannel] : [];
    if (await act({ action: "add-idea", topic, title: t, note: bNote, group: item.group, channels: targetChannels, parentId: item.id, toPipeline: false }, "stay")) {
      setBranchTitle("");
      setBranchNote("");
      setBranching(false);
      onChanged();
    }
  };

  const launchTopic = item.channels?.length === 1 ? item.channels[0]! : topic;
  const includedCount = PILLARS.filter((p) => item.pillars?.[p.id] === "yes").length;
  const skippedCount = PILLARS.filter((p) => item.pillars?.[p.id] === "skip").length;
  const currentStageIdx = STAGES.findIndex((s) => s.id === item.stage);

  return (
    <div className="idea-detail">
      <div className="studio-bar">
        <button type="button" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden />
          Volver al banco
        </button>
        <span className="studio-badge" data-stage={item.stage}>
          {STAGES.find((s) => s.id === item.stage)?.label}
        </span>
      </div>

      {/* Mapa de progreso estilo videojuego (6 etapas clicables + guía de qué pasa y cuánto cuesta) */}
      <div className="phase-map">
        <div className="phase-track" role="group" aria-label="Progreso de la pieza">
          {STAGES.map((s, idx) => {
            const done = idx < currentStageIdx;
            const current = idx === currentStageIdx;
            return (
              <button
                type="button"
                key={s.id}
                className="phase-node"
                data-done={done}
                data-current={current}
                disabled={busy}
                onClick={() => {
                  if (idx > currentStageIdx) playQuestAdvance();
                  else playClick();
                  void patch({ stage: s.id });
                }}
              >
                <span className="phase-num" aria-hidden>{done ? "✓" : idx + 1}</span>
                <span className="phase-label">{s.short}</span>
              </button>
            );
          })}
        </div>
        <p className="phase-guide">{STAGE_GUIDE[item.stage]}</p>
      </div>

      {editing ? (
        <form
          className="form studio-card"
          onSubmit={(e) => {
            e.preventDefault();
            void patch({ title: title.trim(), note: note.trim(), group: group.trim() }).then(() => setEditing(false));
          }}
        >
          <TextField label="Título" value={title} onChange={setTitle} />
          <div className="field">
            <label htmlFor="detail-cat">Categoría (deja vacío para autocategorizar o escribe una nueva)</label>
            <input id="detail-cat" list="studio-categories" placeholder="Automática" value={group} onChange={(e) => setGroup(e.target.value)} />
            <datalist id="studio-categories">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <TextField label="Notas / Enfoque y desarrollo" long={5} value={note} onChange={setNote} />
          <div className="buttons">
            <button type="button" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            <button type="submit" className="primary" disabled={busy || title.trim().length < 2}>
              Guardar cambios
            </button>
          </div>
        </form>
      ) : (
        <div className="studio-card detail-hero">
          <small className="detail-group">
            {item.group} · {STATUS_LABEL[item.status]}
          </small>
          <h3>{item.title}</h3>
          <p>{item.note || "Todavía no tiene nota. Dale a Editar para anotar el enfoque o responde las preguntas de abajo."}</p>
          {availableChannels && (
            <div className="channel-assign">
              <span>Canal:</span>
              {availableChannels.map((ch) => {
                const on = (item.channels ?? []).includes(ch.id);
                return (
                  <button type="button" key={ch.id} data-channel={ch.id} aria-pressed={on} disabled={busy} onClick={() => toggleChannel(ch.id)}>
                    {ch.label}
                  </button>
                );
              })}
              {!(item.channels ?? []).length && <small>Por definir (el Showrunner te puede sugerir)</small>}
            </div>
          )}
          {item.discardReason && <p className="note">Motivo de descarte: {item.discardReason}</p>}
          <div className="buttons">
            {item.status !== "discarded" && item.status !== "published" && (
              <button type="button" className="primary" onClick={() => go({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "paths" })}>
                <Play size={14} aria-hidden />
                {nextActionLabel(item.stage)}
              </button>
            )}
            {item.status !== "discarded" && item.status !== "published" && item.stage === "idea" && (
              <>
                <button
                  type="button"
                  onClick={() => go({ at: "start-on", topic: launchTopic, ideaId: item.id, defaultMode: "questions" })}
                  title="Solo entra el Showrunner (~$0.05–$0.12) a hacerte 3–5 preguntas afiladas para ayudarte a descubrir qué quieres contar"
                >
                  <Brain size={14} aria-hidden />
                  Modo psicólogo
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act({ action: "nudge-idea", topic, id: item.id }, "stay").then(onChanged)}
                  title="Genera en 2 segundos un empujón corto de 2 líneas + 1 pregunta (~$0.001)"
                >
                  <Sparkles size={14} aria-hidden />
                  Dar empujón
                </button>
              </>
            )}
            {item.status !== "discarded" && item.status !== "published" && (item.stage === "script" || item.stage === "rundown") && (
              <button type="button" onClick={() => go({ at: "start-on", topic: launchTopic, ideaId: item.id, preset: "publish-kit" })} title="Saltar directo al Kit de publicación y recomendaciones de Thumbnail/Portada">
                <Sparkles size={14} aria-hidden />
                Kit de publicación + Portada
              </button>
            )}
            {item.status === "seed" && (
              <button type="button" disabled={busy} onClick={() => void patch({ status: "pipeline", promoteFirst: true })}>
                ★ Poner en foco (Misión #1)
              </button>
            )}
            {(item.status === "pipeline" || item.status === "filmed") && (
              <>
                <button type="button" disabled={busy} onClick={() => void patch({ promoteFirst: true })} title="Sube esta pieza al puesto #1 de tu Rastreador de Misiones">
                  ★ Poner de primera
                </button>
                <button type="button" disabled={busy} onClick={() => void patch({ status: "seed" })} title="Saca esta pieza de En foco y guárdala tranquila en Semillas">
                  Posponer a Semillas
                </button>
              </>
            )}
            <button type="button" disabled={busy} onClick={() => setEditing(true)}>
              Editar
            </button>
            <button type="button" disabled={busy} onClick={() => setBranching((v) => !v)} title="Duplica esta semilla para hacer otro video con ángulo distinto o formato largo en ZorakD">
              <GitBranch size={14} aria-hidden />
              Sacar derivado
            </button>
            {item.status === "discarded" ? (
              <button type="button" disabled={busy} onClick={() => void patch({ status: "seed", discardReason: "" })}>
                Recuperar idea
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => setDiscarding(true)}>
                Descartar
              </button>
            )}
            <button type="button" disabled={busy} aria-label="Borrar" title="Borrar definitivamente" onClick={() => setDeleting(true)}>
              <Trash2 size={14} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* Sección desplegable de Nota de Voz / Contexto acumulativo con guía */}
      {!editing && !deleting && !discarding && item.status !== "discarded" && item.status !== "published" && (
        <div className="studio-card questions-card" data-open={questionsOpen}>
          <button
            type="button"
            className="questions-toggle"
            aria-expanded={questionsOpen}
            onClick={() => (playClick(), setQuestionsOpen((v) => !v))}
          >
            <h4>
              {questionsOpen ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
              {hasAgentQuestions ? <Brain size={15} aria-hidden /> : <HelpCircle size={15} aria-hidden />}
              {hasAgentQuestions ? "Preguntas del Showrunner para destrabar esta idea" : "Agregar contexto por voz o texto"}
            </h4>
            <span className="questions-state" data-done={!needsLanding}>
              {hasAgentQuestions ? `${item.questions!.length} preguntas` : item.needsQuestions ? "En cola de preguntas" : cleanNote ? "Con contexto ✓" : "Semilla cruda"}
            </span>
          </button>
          {questionsOpen && (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                void saveVoiceContext(false);
              }}
            >
              <div className="context-guide" data-agent={hasAgentQuestions}>
                <span>
                  <HelpCircle size={13} aria-hidden />
                  {hasAgentQuestions
                    ? "Respóndelas hablando seguido en una sola nota de voz (o escribe lo que quieras):"
                    : "Guía rápida para contar tu nota de voz (no hace falta responder todo):"}
                </span>
                <ul>
                  {activeQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>

              <div className="context-free-top">
                <span>Tu nota de contexto (se acumula sin borrar lo anterior)</span>
                <MicButton
                  label="Hablar / Agregar nota de voz"
                  onText={(spoken) => setVoiceContext((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                />
              </div>

              <textarea
                rows={4}
                placeholder="Toca 'Hablar' y cuéntale la historia real al equipo como si fuera un audio, o escríbelo aquí..."
                value={voiceContext}
                onChange={(e) => setVoiceContext(e.target.value)}
              />

              <div className="buttons">
                <button type="submit" className="primary" disabled={busy || !voiceContext.trim()}>
                  Guardar contexto en la semilla
                </button>
                {voiceContext.trim() && (
                  <button type="button" disabled={busy} onClick={() => void saveVoiceContext(true)}>
                    <Play size={14} aria-hidden />
                    Guardar e ir a lanzar
                  </button>
                )}
                {!hasAgentQuestions && item.stage === "idea" && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={Boolean(item.needsQuestions)}
                    onClick={() => void patch({ needsQuestions: !item.needsQuestions })}
                    title="Déjala marcada para incluirla en la próxima sesión en lote de Modo psicólogo"
                  >
                    <Brain size={14} aria-hidden />
                    {item.needsQuestions ? "En cola de preguntas ✓" : "Marcar para pedir preguntas en lote"}
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      {deleting && <Confirm question={`¿Borrar "${item.title}" definitivamente?`} yes="Sí, borrar" danger onNo={() => setDeleting(false)} onYes={() => void act({ action: "delete-idea", topic, id: item.id }, "stay").then(onDeleted)} />}

      {discarding && (
        <form
          className="form studio-card"
          onSubmit={(e) => {
            e.preventDefault();
            void patch({ status: "discarded", discardReason: reason.trim() || "Descartada manualmente" }).then(() => (setDiscarding(false), setReason("")));
          }}
        >
          <TextField label="¿Por qué la descartas?" hint="Así el Showrunner y el equipo no la vuelven a proponer." value={reason} onChange={setReason} />
          <div className="buttons">
            <button type="button" onClick={() => setDiscarding(false)}>
              Cancelar
            </button>
            <button type="submit" className="danger" disabled={busy}>
              Confirmar descarte
            </button>
          </div>
        </form>
      )}

      {/* Ramificar una semilla en otro video distinto o dejarla disponible para YouTube (ZorakD) */}
      {branching && !deleting && !discarding && (
        <form
          className="form studio-card"
          onSubmit={(e) => {
            e.preventDefault();
            void createBranch();
          }}
        >
          <TextField label="Título de la semilla derivada (queda guardada en Semillas, disponible cuando quieras usarla)" placeholder="Ej: Ángulo largo para YouTube (ZorakD)..." value={branchTitle} onChange={setBranchTitle} />
          <div className="quick-channel-picks" role="group" aria-label="Canal de la semilla derivada">
            {([
              ["zorak-d", "ZorakD (YouTube)"],
              ["oiga-esto", "Oiga esto (Reel/TikTok)"],
              ["both", "Ambos"],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className="channel-chip"
                data-ch={val}
                aria-pressed={branchChannel === val}
                onClick={() => (playClick(), setBranchChannel(val))}
              >
                {label}
              </button>
            ))}
          </div>
          <TextField label="Enfoque breve (opcional)" long={2} value={branchNote} onChange={setBranchNote} />
          <div className="buttons">
            <button type="button" onClick={() => setBranching(false)}>
              Cancelar
            </button>
            <button type="submit" className="primary" disabled={busy || branchTitle.trim().length < 2}>
              Guardar semilla derivada
            </button>
          </div>
        </form>
      )}

      {!deleting && !discarding && item.status !== "discarded" && (
        <CoverSketchBox
          topic={topic}
          item={item}
          onChanged={onChanged}
          onOpenKeys={() => go({ at: "keys" })}
        />
      )}

      {/* Opciones avanzadas plegadas para mantener la ficha minimalista y sin abrumar */}
      {!deleting && !discarding && (
        <details className="studio-advanced" open={Boolean(dates.script || dates.shoot || dates.edit || dates.publish || includedCount > 0)}>
          <summary>Opciones avanzadas de la pieza (Fechas en calendario y checklist de {PILLARS.length} Pilares)</summary>
          <div className="studio-advanced-body">
            <div className="studio-card pillars-card">
              <div className="pillars-head">
                <h4>Checklist consciente: {PILLARS.length} Pilares</h4>
                <small>
                  {includedCount} incluidos · {skippedCount} omitidos a propósito · {PILLARS.length - includedCount - skippedCount} pendientes
                </small>
              </div>
              <p className="pillars-tip">Haz clic en cada pilar para alternar: <b>Incluido</b> → <b>Omitido a propósito</b> (por tiempo o temática) → <b>Pendiente</b>.</p>
              <div className="pillars-grid">
                {PILLARS.map((p) => {
                  const st: PillarState = item.pillars?.[p.id] ?? "pending";
                  return (
                    <button type="button" key={p.id} className="pillar-row" data-state={st} disabled={busy} onClick={() => cyclePillar(p.id)}>
                      <span className="pillar-dot" aria-hidden>
                        {st === "yes" ? "✓" : st === "skip" ? "—" : "·"}
                      </span>
                      <span className="pillar-text">
                        <b>{p.name}</b>
                        <small>{p.hint}</small>
                      </span>
                      <em className="pillar-status">{PILLAR_LABEL[st]}</em>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="studio-card detail-schedule">
              <h4>Fechas objetivo (se sincronizan con Google Calendar y tu celular)</h4>
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void patch({ dates, status: item.status === "seed" ? "pipeline" : item.status });
                }}
              >
                <div className="dates-grid">
                  {MILESTONES.map((m) => (
                    <label key={m.key} className="date-input" data-kind={m.color}>
                      <span>{m.label}</span>
                      <input type="date" value={dates[m.key] ?? ""} onChange={(e) => setDates((prev) => ({ ...prev, [m.key]: e.target.value }))} />
                    </label>
                  ))}
                </div>
                <div className="buttons">
                  <button type="submit" className="primary" disabled={busy}>
                    {busy ? "Guardando" : "Guardar fechas"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pipeline y Calendario

export function PipelineCalendar() {
  const { state, go, act, busy } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const board = useLoaded(() => readList("studio", { topic }), `studio ${topic}`);
  const [tab, setTab] = useState<"board" | "calendar">("board");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  return (
    <div className="studio">
      <Loaded from={board}>
        {(data) => {
          const channelItems = data.shared ? data.items.filter((i) => !i.channels?.length || i.channels.includes(topic)) : data.items;
          return (
            <>
              <div className="studio-bar">
                <div className="studio-tabs" role="tablist">
                  <button type="button" role="tab" aria-selected={tab === "board"} onClick={() => (playClick(), setTab("board"))}>
                    Tablero
                  </button>
                  <button type="button" role="tab" aria-selected={tab === "calendar"} onClick={() => (playClick(), setTab("calendar"))}>
                    Calendario
                  </button>
                </div>
                <div className="studio-bar-actions">
                  {data.gcalConnected ? (
                    <div className="gcal-pill-group" role="group" aria-label="Google Calendar conectado">
                      <button
                        type="button"
                        className="gcal-connected-btn"
                        title="Configuración de tu calendario secundario en Google"
                        onClick={() => go({ at: "gcal" })}
                      >
                        <CalendarDays size={14} aria-hidden />
                        Google Calendar ✓
                      </button>
                      <button
                        type="button"
                        className="gcal-sync-icon-btn"
                        disabled={busy}
                        title="Sincronizar cambios con Google Calendar ahora"
                        aria-label="Sincronizar Google Calendar ahora"
                        onClick={() => void act({ action: "gcal-sync", topic }, "stay").then(board.again)}
                      >
                        <RefreshCw size={13} aria-hidden />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title="Conecta un calendario secundario propio en Google sin tocar tus otros calendarios"
                      onClick={() => go({ at: "gcal" })}
                    >
                      <CalendarDays size={14} aria-hidden />
                      Conectar Google Calendar
                    </button>
                  )}
                  <button type="button" onClick={() => go({ at: "idea-bank" })}>
                    <Lightbulb size={15} aria-hidden />
                    Banco de ideas
                  </button>
                </div>
              </div>
              <CadenceHud topic={topic} board={{ ...data, items: channelItems }} onChanged={board.again} />
              {tab === "board" ? (
                <BoardView topic={topic} items={channelItems} selectedId={selectedId} onSelect={setSelectedId} onChanged={board.again} />
              ) : (
                <CalendarView
                  items={channelItems}
                  onPickItem={(id) => {
                    playClick();
                    setSelectedId(id);
                    setTab("board");
                  }}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

function CadenceHud({ topic, board, onChanged }: { topic: string; board: StudioBoard; onChanged(): void }) {
  const { act, busy } = useOffice();
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(board.cadence.current);
  const [target, setTarget] = useState(board.cadence.target);
  const [horizon, setHorizon] = useState(board.cadence.horizon);
  const [notes, setNotes] = useState(board.cadence.notes ?? "");

  const today = todayIso();
  const { overdue, nextMilestone } = useMemo(() => {
    let late = 0;
    let soonest: { date: string; label: string; title: string } | null = null;
    for (const item of board.items) {
      if (item.status === "published" || item.status === "discarded") continue;
      for (const m of MILESTONES) {
        const d = item.dates[m.key];
        if (!d) continue;
        if (d < today) late++;
        else if (!soonest || d < soonest.date) soonest = { date: d, label: m.label, title: item.title };
      }
    }
    return { overdue: late, nextMilestone: soonest };
  }, [board.items, today]);

  if (editing) {
    return (
      <form
        className="form studio-card"
        onSubmit={(e) => {
          e.preventDefault();
          void act({ action: "set-cadence", topic, current: current.trim(), target: target.trim(), horizon: horizon.trim(), notes: notes.trim() || undefined }, "stay").then((ok) => ok && (setEditing(false), onChanged()));
        }}
      >
        <TextField label="Ritmo actual" placeholder="Ej: 1 video al mes" value={current} onChange={setCurrent} />
        <TextField label="Meta de ritmo" placeholder="Ej: 1 video a la semana" value={target} onChange={setTarget} />
        <TextField label="Plazo para llegar" placeholder="Ej: En 4 meses" value={horizon} onChange={setHorizon} />
        <TextField label="Nota para el Showrunner" long={2} value={notes} onChange={setNotes} />
        <div className="buttons">
          <button type="button" onClick={() => setEditing(false)}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={busy || !current.trim() || !target.trim()}>
            Guardar meta
          </button>
        </div>
      </form>
    );
  }

  return (
    <section className="cadence-hud" data-overdue={overdue > 0}>
      <div>
        <span className="hud-kicker">
          <Flame size={14} aria-hidden />
          Ritmo del canal · {nameOf(topic)}
        </span>
        <p>
          <b>{board.cadence.current}</b> → <b>{board.cadence.target}</b> <small>({board.cadence.horizon})</small>
        </p>
        <p className="hud-status">
          {overdue > 0
            ? `${overdue} fecha${overdue === 1 ? "" : "s"} vencida${overdue === 1 ? "" : "s"} — el Showrunner te va a empujar en esto.`
            : nextMilestone
              ? `Próximo hito: ${nextMilestone.label} de "${nextMilestone.title}" (${shortDate(nextMilestone.date)}).`
              : "Ponle fechas de guion, grabación, edición y publicación a tus piezas activas para activar el seguimiento."}
        </p>
      </div>
      <button type="button" onClick={() => setEditing(true)}>
        Ajustar meta
      </button>
    </section>
  );
}

function BoardView({ topic, items, selectedId, onSelect, onChanged }: { topic: string; items: StudioItem[]; selectedId: string | null; onSelect(id: string | null): void; onChanged(): void }) {
  const active = items.filter((i) => i.status === "pipeline" || i.status === "filmed" || i.status === "published");
  if (!active.length) return <p className="note">Todavía no hay piezas en el pipeline. Pasa alguna desde el Banco de ideas.</p>;

  return (
    <div className="pipeline-groups">
      {STAGES.map((stage) => {
        const list = active.filter((i) => i.stage === stage.id);
        if (!list.length) return null;
        return (
          <section key={stage.id} className="pipeline-group">
            <h3>
              {stage.label} <span>{list.length}</span>
            </h3>
            <ul className="studio-list">
              {list.map((item) => (
                <PipelineCard key={item.id} topic={topic} item={item} open={selectedId === item.id} onToggle={() => (playClick(), onSelect(selectedId === item.id ? null : item.id))} onChanged={onChanged} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function PipelineCard({ topic, item, open, onToggle, onChanged }: { topic: string; item: StudioItem; open: boolean; onToggle(): void; onChanged(): void }) {
  const { act, go, busy } = useOffice();
  const [dates, setDates] = useState<ContentDates>(item.dates);
  const [nextStep, setNextStep] = useState(item.nextStep ?? "");
  const today = todayIso();
  const hasAnyDate = MILESTONES.some((m) => Boolean(item.dates[m.key]));

  const savePatch = async (patch: Partial<StudioItem>) => {
    if (await act({ action: "update-idea", topic, id: item.id, ...patch }, "stay")) onChanged();
  };

  return (
    <li className="studio-item" data-open={open}>
      <button type="button" className="studio-head" onClick={onToggle}>
        <span>
          <b>{item.title}</b>
          <small>{item.nextStep || item.note || "Sin siguiente paso anotado"}</small>
        </span>
      </button>
      {hasAnyDate ? (
        <div className="date-chips">
          {MILESTONES.map((m) => {
            const d = item.dates[m.key];
            const late = Boolean(d && d < today && item.stage !== "published");
            return (
              <span key={m.key} className="date-chip" data-kind={m.color} data-set={Boolean(d)} data-late={late}>
                <i>{m.label}:</i> {d ? shortDate(d) : "—"}
              </span>
            );
          })}
        </div>
      ) : (
        !open && (
          <button type="button" className="date-empty-hint" onClick={onToggle}>
            <CalendarDays size={13} aria-hidden />
            Sin fechas asignadas · clic para programar
          </button>
        )
      )}

      {open && (
        <div className="studio-detail">
          <div className="stage-picker" role="group" aria-label="Fase actual">
            {STAGES.map((s) => (
              <button type="button" key={s.id} aria-pressed={item.stage === s.id} disabled={busy} onClick={() => void savePatch({ stage: s.id })}>
                {s.short}
              </button>
            ))}
          </div>

          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              void savePatch({ dates, nextStep: nextStep.trim() });
            }}
          >
            <div className="dates-grid">
              {MILESTONES.map((m) => (
                <label key={m.key} className="date-input" data-kind={m.color}>
                  <span>{m.label}</span>
                  <input type="date" value={dates[m.key] ?? ""} onChange={(e) => setDates((prev) => ({ ...prev, [m.key]: e.target.value }))} />
                </label>
              ))}
            </div>
            <TextField label="Próximo paso concreto" value={nextStep} onChange={setNextStep} />
            <div className="buttons">
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Guardando" : "Guardar fechas y paso"}
              </button>
              {item.stage !== "published" && (
                <button type="button" onClick={() => go({ at: "start-on", topic, ideaId: item.id, defaultMode: "paths" })}>
                  <Sparkles size={14} aria-hidden />
                  {nextActionLabel(item.stage)}
                </button>
              )}
              <button type="button" onClick={() => go({ at: "notes", topic })}>
                Ver archivos
              </button>
            </div>
          </form>
        </div>
      )}
    </li>
  );
}

interface DayEvent {
  date: string;
  kind: keyof ContentDates;
  label: string;
  item: StudioItem;
}

function CalendarView({ items, onPickItem }: { items: StudioItem[]; onPickItem(id: string): void }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [pickedDay, setPickedDay] = useState<string>(todayIso());

  const eventsByDay = useMemo(() => {
    const map = new Map<string, DayEvent[]>();
    for (const item of items) {
      if (item.status === "discarded") continue;
      for (const m of MILESTONES) {
        const d = item.dates[m.key];
        if (!d) continue;
        const list = map.get(d) ?? [];
        list.push({ date: d, kind: m.key, label: m.label, item });
        map.set(d, list);
      }
    }
    return map;
  }, [items]);

  const first = new Date(year, month, 1);
  const startPad = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = [
    ...Array.from({ length: startPad }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${year}-${String(month + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`),
  ];

  const shift = (delta: number) => {
    playClick();
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  };

  const today = todayIso();
  const dayEvents = eventsByDay.get(pickedDay) ?? [];

  return (
    <div className="calendar">
      <div className="cal-nav">
        <button type="button" className="plain" aria-label="Mes anterior" onClick={() => shift(-1)}>
          <ChevronLeft size={18} aria-hidden />
        </button>
        <b>
          {MONTHS_ES[month]} {year}
        </b>
        <button type="button" className="plain" aria-label="Mes siguiente" onClick={() => shift(1)}>
          <ChevronRight size={18} aria-hidden />
        </button>
      </div>

      <div className="cal-legend">
        {MILESTONES.map((m) => (
          <span key={m.key} data-kind={m.color}>
            <i />
            {m.label}
          </span>
        ))}
      </div>

      <div className="cal-grid">
        {DAYS_ES.map((d) => (
          <span key={d} className="cal-dow">
            {d}
          </span>
        ))}
        {cells.map((iso, idx) => {
          if (!iso) return <span key={`pad-${idx}`} className="cal-pad" />;
          const evs = eventsByDay.get(iso) ?? [];
          return (
            <button type="button" key={iso} className="cal-day" data-today={iso === today} data-picked={iso === pickedDay} data-has={evs.length > 0} onClick={() => (playClick(), setPickedDay(iso))}>
              <span>{Number(iso.slice(-2))}</span>
              {evs.length > 0 && (
                <div className="cal-dots">
                  {evs.slice(0, 4).map((e, i) => (
                    <i key={`${e.item.id}-${e.kind}-${i}`} data-kind={e.kind} />
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="cal-agenda">
        <h4>{shortDate(pickedDay)}</h4>
        {!dayEvents.length ? (
          <p className="note">Sin hitos programados para este día. Asigna fechas en la pestaña Tablero.</p>
        ) : (
          <ul className="studio-list">
            {dayEvents.map((e) => (
              <li key={`${e.item.id}-${e.kind}`} className="studio-item">
                <button type="button" className="studio-head" onClick={() => onPickItem(e.item.id)}>
                  <span>
                    <b>{e.item.title}</b>
                    <small>{STAGES.find((s) => s.id === e.item.stage)?.label}</small>
                  </span>
                  <span className="date-chip" data-kind={e.kind} data-set="true">
                    {e.label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

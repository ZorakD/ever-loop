import { Brain, FileText, FolderOpen, FolderPlus, HelpCircle, MonitorPlay, NotebookText, Plus, ScrollText, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PLACES } from "../../src/cli/live/menu.ts";
import type { IdeaDeliverable, Ready, StudioItem } from "../server/types.ts";
import { readList, readPage, send } from "./api.ts";
import { Loaded, Menu, nameOf, Prose, Sections, usd, useLoaded } from "./bits.tsx";
import { useOffice, type SessionPreset } from "./context.ts";
import { t } from "./es.ts";
import { Choices, Spend, TextField } from "./forms.tsx";
import { MicButton } from "./Mic.tsx";
import { asName, SendButton } from "./Panel.tsx";

/** Builds, and starting sessions of any kind. */

export function Builds() {
  const { go } = useOffice();
  const builds = useLoaded(() => readList("builds"), "builds");
  return (
    <>
      <Menu entries={[{ label: t(PLACES["build new"].label), icon: Plus, main: true, about: "Lo describes tú. Gratis hasta que el equipo arranque.", onChoose: () => go({ at: "new-build" }) }]} />
      <Loaded from={builds}>{(list) => <Menu entries={list.map((b) => ({ label: b.title, hint: b.state, about: b.problem ?? (b.title.toLowerCase().replaceAll(" ", "-") === b.name ? undefined : b.name), onChoose: () => go({ at: "build", name: b.name }) }))} />}</Loaded>
    </>
  );
}

export function NewBuild() {
  const { state, act, go } = useOffice();
  const [goal, setGoal] = useState("");
  const [name, setName] = useState("");
  const [place, setPlace] = useState<"shared" | "own">("shared");
  const [repository, setRepository] = useState("");
  const [way, setWay] = useState<"whole" | "plan">("whole");
  const missing =
    goal.trim().length < 20 ? "Describe primero el objetivo en una o dos frases"
    : !/^[a-z][a-z0-9-]+$/.test(name) ? "Escribe primero un nombre corto"
    : place === "own" && !repository.trim() ? "Escribe primero la dirección del repositorio"
    : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing) return;
        void act({ action: "new-build", name, goal, askFirst: way === "plan", ...(place === "own" ? { repository: repository.trim() } : {}) }, "back").then((ok) => ok && go({ at: "build", name }));
      }}
    >
      <TextField label="What should the team build?" hint="What it is, who it is for, what it must have, and sites or styles you like. Write as much as you want, or paste your whole prompt." long={9} value={goal} onChange={setGoal} />
      <TextField label="A short name" hint="Lowercase letters, numbers and dashes." placeholder="bakery-site" value={name} onChange={(v) => setName(asName(v))} />
      <Choices
        label="How should the team work?"
        value={way}
        onChange={setWay}
        options={[
          { value: "whole", label: "From start to finish", about: "The manager decides and delivers. Nobody asks you anything" },
          { value: "plan", label: "Show me the plan first", about: "The team plans, then stops until you say yes" },
        ]}
      />
      <Choices
        label="Where should the code go?"
        value={place}
        onChange={setPlace}
        options={[
          state.publishes ? { value: "shared", label: "Into your results repository", about: "In a folder of its own, with the date and the name" } : { value: "shared", label: "Only into the session's files", about: "No results repository is connected" },
          { value: "own", label: "Into a repository of its own", about: "Better for work you hand over, such as a client's website" },
        ]}
      />
      {place === "own" && <TextField label="Its address on GitHub" hint="Create it with a README first, and allow your EverLoop token to write to it." placeholder="https://github.com/you/bakery-site" value={repository} onChange={setRepository} />}
      <p>Saving is free and starts nothing. You can add files, such as a logo or photos, in the next step.</p>
      <SendButton label="Save the build" missing={missing} />
    </form>
  );
}

export function BuildView({ name }: { name: string }) {
  const { go, act, session } = useOffice();
  // The plan and the state change when the team starts or stops.
  const build = useLoaded(() => readList("build", { of: name }), `${name} ${session?.id} ${session?.running}`);
  return (
    <Loaded from={build}>
      {(b) => {
        const approved = !b.needsApproval;
        const answer = (kind: "approve" | "change" | "more") => () => go({ at: "answer", name, kind, approved });
        return (
          <>
            <p className="facts">{b.facts}</p>
            {!b.running && (
              <Menu
                entries={[
                  !b.lastSession && { label: "Start the team", main: true, about: approved ? "You choose the amount. The manager does the rest." : "You choose the amount. Nothing is built before your yes.", onChoose: () => go({ at: "start-on", topic: name }) },
                  b.lastSession !== null && b.plan !== null && !approved && { label: "Approve the plan, and build it", main: true, about: "You choose the amount.", onChoose: answer("approve") },
                  b.lastSession !== null && (b.plan !== null || approved) && { label: approved ? "Ask for changes" : "Ask for changes to the plan", about: approved ? "The team changes what is built." : "The team changes it, and asks you again.", onChoose: answer("change") },
                  b.lastSession !== null && (approved || b.plan === null) && { label: approved ? "Go on" : "Go on planning", about: approved ? "With what is still open on the checklist." : "The session stopped before the plan was written.", onChoose: answer("more") },
                ]}
              />
            )}
            <Menu
              entries={[
                b.lastSession !== null && { label: t(PLACES.preview.label), icon: MonitorPlay, about: b.running ? "La web hasta donde el equipo ha publicado." : "La web que construyó el equipo.", onChoose: () => go({ at: "preview", name }) },
                b.lastSession !== null && { label: "Abrir imágenes y archivos", icon: FolderOpen, about: "Los descarga a este PC y abre la carpeta.", onChoose: () => void act({ action: "open-results", topic: name }, "stay") },
                b.lastSession !== null && { label: "Leer el brief", icon: FileText, about: "Lo que hizo la última jornada.", onChoose: () => go({ at: "page", title: "Brief", query: { name: "brief", session: b.lastSession! } }) },
                b.lastSession !== null && { label: "Memoria y notas del equipo", icon: NotebookText, about: "Todo lo que dejaron escrito.", onChoose: () => go({ at: "notes", topic: name }) },
                { label: "Agregar archivos para el equipo", icon: FolderPlus, about: "Abre una carpeta. Se usa desde la próxima jornada. Nada confidencial.", onChoose: () => void act({ action: "open-build-files", build: name }, "stay") },
              ]}
            />
            {b.plan && (
              <>
                <h3>
                  <ScrollText size={18} aria-hidden /> The plan
                </h3>
                <Prose>{b.plan}</Prose>
              </>
            )}
            <Sections sections={b.sections} />
          </>
        );
      }}
    </Loaded>
  );
}

/** What has to be right before a session can start. The team is set up or updated first, which is free. */
function WhenReady({ topic, children }: { topic: string; children(ready: Ready): ReactNode }) {
  const { act, busy } = useOffice();
  const ready = useLoaded(() => readList("ready", { topic }), topic);
  return (
    <Loaded from={ready}>
      {(r) => {
        if (r.running) return <p>Ya hay una jornada corriendo, y solo puede correr una a la vez. Ciérrala o párala primero; luego puedes retomarla.</p>;
        if (r.team) {
          return (
            <div className="form">
              <p>{r.team === "setup" ? "Este equipo todavía no está creado en tu cuenta de Anthropic. Crearlo es gratis." : "Hay cambios nuevos en ajustes, reglas o instrucciones. Actualiza el equipo primero (es gratis)."}</p>
              <button type="button" className="primary wide" disabled={busy} onClick={() => void act({ action: "update-team", topic }, "stay").then(ready.again)}>
                {busy ? "Un momento" : r.team === "setup" ? "Crear el equipo (gratis)" : "Actualizar el equipo (gratis)"}
              </button>
            </div>
          );
        }
        return children(r);
      }}
    </Loaded>
  );
}

const without = (r: Ready) => (r.publishing ? `${r.publishing} Arrancará sin publicar en GitHub.` : null);

export const VOICE_CONTEXT_GUIDES = [
  "¿Qué pasó exactamente (o qué te disparó la idea) y cómo terminó hoy?",
  "¿Qué detalle real, frase, lugar o momento específico quieres que entre?",
  "¿Qué enfoque o tono buscas y con qué material o locación cuentas?",
];

function cleanStoredNote(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  return /^capturada desde el celular$/i.test(trimmed) ? "" : trimmed;
}

function InlineDeliverableReader({
  deliverable,
  defaultOpen,
}: {
  deliverable: IdeaDeliverable;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const page = useLoaded(
    () => (open ? readPage({ name: "note", topic: deliverable.topic, path: deliverable.path }) : Promise.resolve(null)),
    `${open ? "open" : "closed"}:${deliverable.topic}:${deliverable.path}`,
  );
  return (
    <details
      className="inline-deliverable-preview"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <FileText size={14} aria-hidden />
        <span>
          {open ? `Ocultar ${deliverable.label} entregados por el equipo` : `Leer ${deliverable.label} entregados por el equipo`}
        </span>
      </summary>
      {open && (
        <div className="inline-deliverable-body">
          <Loaded from={page}>
            {(p) => (p ? p.kind === "markdown" ? <Prose>{p.text}</Prose> : <pre tabIndex={0}>{p.text}</pre> : null)}
          </Loaded>
        </div>
      )}
    </details>
  );
}

function buildIdeaKickoffPrompt(
  item: StudioItem,
  topic: string,
  canonicalContext: string,
  mode: "paths" | "questions",
  forceKit = false,
  freshInstruction = "",
): string {
  const sttAndBibleRule = `NOTA SOBRE DICTADO POR VOZ (STT) Y BIBLIA PERSONAL (/creator/perfil.md): Las notas del creador suelen venir de transcripción automática de voz (español colombiano + spanglish); interpreta por fonética y contexto cualquier palabra mal transcrita sin tomar errores obvios de micrófono literalmente. Consulta siempre /creator/perfil.md para sugerir conexiones orgánicas con vivencias, deportes/hobbies o contextos reales del creador cuando ayuden a aterrizar la historia (sin inventar hechos no confirmados), y si en el contexto de abajo menciona algún dato personal, actividad o expresión nueva sobre su vida, agrégalo al final de /creator/perfil.md.`;

  if (mode === "questions" && !forceKit) {
    return [
      `MODO PSICÓLOGO EDITORIAL (SOLO PREGÚNTAME PRIMERO — JORNADA ULTRA CORTA Y ECONÓMICA):`,
      `PROHIBIDO delegar o despertar al Investigador, Guionista o Director Creativo en esta jornada. Trabaja ÚNICAMENTE tú como Showrunner actuando como un psicólogo editorial agudo para ayudarme a descubrir y centrar qué quiero contar con la semilla (#${item.id}) "${item.title}".`,
      sttAndBibleRule,
      canonicalContext
        ? `Contexto parcial que ya tengo:\n${canonicalContext}`
        : `Todavía es una semilla cruda sin contexto desarrollado.`,
      `Haz únicamente esto y cierra la jornada de inmediato:`,
      `1. Revisa /creator/perfil.md y propón 1 o 2 hipótesis breves de ángulos o conexiones con mi vida real por donde esta idea podría brillar en ${nameOf(topic)}.`,
      `2. Formula entre 3 y 5 preguntas concretas, empáticas y fáciles de responder por voz (sin asumir hechos que no te he contado) para sacar la historia real, la tensión y el material.`,
      `3. Guarda esas preguntas en /ideas/curaduria.json dentro de "updates" usando el id exacto "${item.id}" y title "${item.title}" en el campo "questions" (sin borrar mi nota actual), muéstramelas claras en tu mensaje final y detente inmediatamente.`,
    ].join("\n\n");
  }

  const contextBlock = canonicalContext
    ? `\n\nHECHOS Y CONTEXTO CANÓNICO DEL CREADOR (NO ASUMIR ESCENARIOS CONTRARIOS — SI FALTA ALGÚN DATO PERSONAL CRÍTICO, PREGÚNTALO AL CERRAR EN VEZ DE INVENTARLO):\n${canonicalContext}\n\n${sttAndBibleRule}`
    : `\n\n(Todavía no agregué contexto extra: no asumas hechos personales no confirmados; revisa /creator/perfil.md por si encaja proponer un puente con alguna vivencia o hobby real mío como opción. ${sttAndBibleRule})`;

  if (forceKit || item.stage === "edit") {
    return `Genera la Fase 4 (Kit de Publicación Final + 3 Recomendaciones de Thumbnail/Portada listo para copiar) en /kits/ para (#${item.id}) "${item.title}". Incluye: (1) 3 recomendaciones accionables de Thumbnail/Portada fotografiables por mí (encuadre, expresión natural, contraste y texto de 0-4 palabras que NO repita el título; o portada 9:16 con zona segura 4:5 + Fotograma 0 si es vertical), y (2) bloques copiables separados por plataforma (YouTube largo: 3 títulos, descripción con capítulos/timestamps iniciando en 00:00, tags SEO y comentario fijado; vertical corto: caption de Instagram Reels + hashtags aparte del texto con keywords SEO de TikTok).${contextBlock}`;
  }

  switch (item.stage) {
    case "idea":
      return `Trabaja únicamente la Fase 1 (Premisa + 3 caminos narrativos con investigación ligera) para (#${item.id}) "${item.title}".${contextBlock}\n\nDetente al entregar los 3 caminos para que yo elija.`;
    case "premise": {
      const choiceLine = freshInstruction.trim()
        ? `\n\nELECCIÓN DE CAMINO Y AJUSTES DEL CREADOR (PRIORIDAD MÁXIMA):\n${freshInstruction.trim()}`
        : `\n\n(El creador pidió avanzar con el camino más sólido entre los 3 entregados en /premises/).`;
      return `Continúa con la Fase 2 (Guion + 3 ganchos + semillas de Thumbnail/Portada) para (#${item.id}) "${item.title}".${choiceLine}${contextBlock}\n\nRespeta estrictamente el tiempo del canal y detente para back-and-forth.`;
    }
    case "script":
    case "rundown":
      return `Construye la Fase 3 (Escaleta técnica A/V a 2 columnas y lista de B-roll innegociable) para el guion validado de (#${item.id}) "${item.title}".${contextBlock}`;
    default:
      return `Revisa el estado actual y siguiente paso para (#${item.id}) "${item.title}".${contextBlock}`;
  }
}

function buildPresetPrompt(preset: SessionPreset, flaggedCount: number, presetTitle: string | undefined, extraUserNote: string): string {
  const extra = extraUserNote.trim() ? `\n\nIndicaciones adicionales del creador (dictadas por voz o texto):\n${extraUserNote.trim()}` : "";
  if (preset === "psychologist-batch") {
    const scopeHint =
      flaggedCount > 0
        ? `Prioriza especialmente las ${flaggedCount} semilla(s) marcadas con \`[pide preguntas]\` en /ideas/banco.md (y suma hasta completar 5-8 semillas crudas si ves otras ambiguas).`
        : `Examina por encima las 5-8 semillas más crudas o ambiguas de /ideas/banco.md que aún no tengan enfoque claro.`;
    return `SESIÓN DE ORGANIZACIÓN Y MODO PSICÓLOGO EN LOTE (ULTRA CORTA Y ECONÓMICA — PROHIBIDO DELEGAR A INVESTIGADOR, GUIONISTA O DIRECTOR CREATIVO): trabaja ÚNICAMENTE tú como Showrunner actuando como psicólogo editorial y consultando /creator/perfil.md. ${scopeHint} Para cada una: (1) no inventes hechos personales no confirmados, (2) deja en "reason" 1-2 hipótesis breves de ángulos o conexiones con mi vida, y (3) escribe en "questions" de 2 a 4 preguntas afiladas y fáciles de responder por voz desde mi celular. Guarda todo en /ideas/curaduria.json bajo "updates" usando los (#id) exactos (sin sobrescribir mis notas originales) y cierra la jornada de inmediato.${extra}`;
  }
  if (preset === "profile-bank") {
    return `Jornada de Perfilado del Banco y Sinergias (corta y barata, sin escribir guiones completos): lee /ideas/banco.md y /creator/perfil.md, convierte las semillas crudas en mini-premisas cortas (enfoque cotidiano, fondo y material) sin borrar la semilla original, sugiere cuáles de los 8 Pilares aplican, agrega 1-2 preguntas en "questions" si alguna es ambigua y propón 3-5 "synergies" + Top priorizado en /ideas/curaduria.json y /ideas/sinergias.md para aplicarlo en 1 clic.${extra}`;
  }
  if (preset === "choose-path") {
    return `Sobre "${presetTitle ?? "la última entrega del tablero"}": continúa con la siguiente fase siguiendo esta elección y ajustes míos (recuerda que puede venir de dictado por voz STT):\n${extraUserNote.trim() || "Avanza con tu camino recomendado."}`;
  }
  return extraUserNote.trim();
}

const PRESET_META: Record<Exclude<SessionPreset, "publish-kit">, { title: string; summary: string; cost: string; fieldLabel: string; placeholder: string }> = {
  "psychologist-batch": {
    title: "Modo psicólogo para tus semillas crudas",
    summary: "Solo entra el Showrunner (sin despertar a los demás agentes): revisa tus semillas más dudosas, te sugiere por dónde brillarían y te deja preguntas cortas que viajan directo a tu PC y celular.",
    cost: "Costo típico ~$0.08–$0.20",
    fieldLabel: "¿Quieres pedirle que revise alguna semilla o tema en especial? (opcional)",
    placeholder: "Déjalo vacío para que elija las más crudas, o háblale por voz aquí...",
  },
  "profile-bank": {
    title: "Perfilar banco de ideas y buscar sinergias",
    summary: "El Showrunner revisa tus semillas sueltas, les da una mini-estructura corta (sin borrar tu nota original), sugiere canal/pilares y detecta cruces entre ideas para aplicar en 1 clic.",
    cost: "Costo típico ~$0.20–$0.50",
    fieldLabel: "¿Alguna prioridad o enfoque para este perfilado? (opcional)",
    placeholder: "Déjalo vacío para revisar todo el banco, o dicta una indicación...",
  },
  "choose-path": {
    title: "Elegir camino y pasar a la siguiente fase",
    summary: "Dile con naturalidad cuál de los 3 caminos te gustó más (o si quieres combinar partes de dos caminos) para que el equipo escriba el borrador.",
    cost: "Costo típico ~$0.35–$0.80",
    fieldLabel: "¿Qué camino eliges o qué ajustes quieres?",
    placeholder: "Ej: Me voy por el camino 2, pero usando el gancho del camino 1 y manteniendo un tono relajado...",
  },
};

export function StartOn({
  topic,
  initialNote,
  ideaId,
  defaultMode = "paths",
  preset,
  presetTitle,
  suggestedUsd,
}: {
  topic: string;
  initialNote?: string;
  ideaId?: string;
  defaultMode?: "paths" | "questions";
  preset?: SessionPreset;
  presetTitle?: string;
  suggestedUsd?: number;
}) {
  const { state, act, back } = useOffice();
  const [note, setNote] = useState(initialNote ?? "");
  const [pickedIdeaId, setPickedIdeaId] = useState(ideaId ?? "");
  const [mode, setMode] = useState<"paths" | "questions">(defaultMode);
  const [contextText, setContextText] = useState("");
  const exploring = topic === "exploration";
  const isChannel = topic === state.topic?.name || Boolean(state.channels?.some((c) => c.id === topic));
  const studio = useLoaded(async () => (isChannel ? readList("studio", { topic }) : null), `start-studio ${topic}`);
  const build = useLoaded(async () => (exploring || isChannel ? null : { planning: (await readList("build", { of: topic })).needsApproval }), topic);

  const items = studio.value?.items.filter((i) => i.status !== "discarded" && i.status !== "published") ?? [];
  const flaggedCount = items.filter((i) => Boolean(i.needsQuestions)).length;
  const pickedIdea = pickedIdeaId ? items.find((i) => i.id === pickedIdeaId) ?? null : null;
  const forceKit = preset === "publish-kit";
  const canPickMode = Boolean(pickedIdea && !forceKit && (pickedIdea.stage === "idea" || defaultMode === "questions"));
  const effectiveMode: "paths" | "questions" = canPickMode ? mode : "paths";
  const effectiveSuggested =
    pickedIdea && effectiveMode === "questions"
      ? 0.5
      : preset === "psychologist-batch"
        ? suggestedUsd ?? 1
        : suggestedUsd ?? 2;

  const startChannel = (withoutPublishing: boolean) => async (amount: number, overDaily: boolean) => {
    let finalNote: string | undefined;
    if (pickedIdea) {
      const added = contextText.trim();
      const existing = cleanStoredNote(pickedIdea.note);
      if (added) {
        try {
          await send({
            action: "update-idea",
            topic,
            id: pickedIdea.id,
            appendNote: added,
            needsQuestions: false,
            ...(effectiveMode === "paths" && pickedIdea.questions?.length ? { questions: [] } : {}),
          });
        } catch {
          // Non-blocking: context still travels inside the session prompt below.
        }
      }
      const combinedContext = [existing, added].filter(Boolean).join("\n\n");
      finalNote = buildIdeaKickoffPrompt(pickedIdea, topic, combinedContext, effectiveMode, forceKit, added);
    } else if (preset && preset !== "publish-kit") {
      finalNote = buildPresetPrompt(preset, flaggedCount, presetTitle, note);
    } else if (note.trim()) {
      finalNote = exploring ? `Look in this area: ${note.trim()}` : note.trim();
    }
    const ok = await act({
      action: "start",
      topic,
      usd: amount,
      overDaily,
      withoutPublishing,
      note: finalNote,
      ...(pickedIdea ? { ideaId: pickedIdea.id } : {}),
    });
    if (!ok) back();
  };

  const startBuild = (withoutPublishing: boolean) => (amount: number, overDaily: boolean) =>
    void act({ action: "start", topic, usd: amount, overDaily, withoutPublishing }).then((ok) => ok || back());

  const activePresetMeta = preset && preset !== "publish-kit" ? PRESET_META[preset] : null;

  return (
    <WhenReady topic={topic}>
      {(ready) =>
        exploring || isChannel ? (
          <Spend
            label="Tope máximo de seguridad para esta jornada"
            suggested={effectiveSuggested}
            question={(n) =>
              pickedIdea && effectiveMode === "questions"
                ? `¿Iniciar Modo psicólogo (solo preguntas del Showrunner) para "${pickedIdea.title}" en ${nameOf(topic)} con tope de ${usd(n)}?`
                : `¿Iniciar esta jornada en ${nameOf(topic)} con tope de ${usd(n)}?`
            }
            yes="Sí, arrancar"
            button={
              pickedIdea
                ? effectiveMode === "questions"
                  ? "Pedir preguntas al Showrunner"
                  : forceKit || pickedIdea.stage === "edit"
                    ? "Generar Kit de publicación + Portada"
                    : pickedIdea.stage === "premise"
                      ? "Escribir Guion con este camino"
                      : pickedIdea.stage === "script" || pickedIdea.stage === "rundown"
                        ? "Armar Escaleta A/V"
                        : "Pedir los 3 caminos"
                : preset === "psychologist-batch"
                  ? "Preparar preguntas para mis semillas"
                  : preset === "profile-bank"
                    ? "Perfilar mi banco de ideas"
                    : "Iniciar jornada"
            }
            missing={preset === "choose-path" && !note.trim() ? "Dile primero qué camino elegiste" : null}
            warning={without(ready)}
            onSpend={(amt, over) => void startChannel(ready.publishing !== null)(amt, over)}
          >
            {isChannel && !initialNote && !preset && items.length > 0 && !ideaId && (
              <div className="seed-picker-box">
                <label htmlFor="start-seed-select">¿Sobre qué pieza o semilla quieres trabajar?</label>
                <select
                  id="start-seed-select"
                  value={pickedIdeaId}
                  onChange={(e) => {
                    setPickedIdeaId(e.target.value);
                    setMode("paths");
                  }}
                >
                  <option value="">— Jornada libre (seguir pipeline o dar indicación general) —</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.status === "pipeline" ? "🔥 " : it.questions?.length ? "🧠 " : "• "}
                      {it.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {pickedIdea ? (
              <div className="context-brief-wrap">
                <div className="context-piece-banner">
                  <small>
                    {forceKit || pickedIdea.stage === "edit"
                      ? "Fase 4 · Kit final + Portada"
                      : pickedIdea.stage === "premise"
                        ? "Fase 2 · Elegir entre los 3 caminos y escribir Guion"
                        : pickedIdea.stage === "script" || pickedIdea.stage === "rundown"
                          ? "Fase 3 · Escaleta técnica A/V + B-roll"
                          : "Fase 1 · Premisa + 3 caminos narrativos"}{" "}
                    · {nameOf(topic)}
                  </small>
                  <b>{pickedIdea.title}</b>
                </div>

                {pickedIdea.deliverables && pickedIdea.deliverables.length > 0 && (
                  <div className="inline-deliverables-stack">
                    {pickedIdea.deliverables
                      .filter((d) => d.kind === "premise" || d.kind === "script" || d.kind === "kit")
                      .map((d, idx) => (
                        <InlineDeliverableReader
                          key={`${d.topic}:${d.path}`}
                          deliverable={d}
                          defaultOpen={idx === 0 && pickedIdea.stage === "premise" && d.kind === "premise"}
                        />
                      ))}
                  </div>
                )}

                {canPickMode && (
                  <Choices
                    label="¿Qué quieres que haga el equipo hoy?"
                    value={mode}
                    onChange={setMode}
                    options={[
                      {
                        value: "paths",
                        label: "Generar 3 caminos (equipo completo)",
                        about: "Investiga datos reales, escribe 3 enfoques distintos con ganchos y los audita (~$0.30–$0.80).",
                      },
                      {
                        value: "questions",
                        label: "Modo psicólogo: solo pregúntame primero (~$0.05–$0.12)",
                        about: "Solo entra el Showrunner a proponerte ángulos y 3–5 preguntas para centrar la idea.",
                      },
                    ]}
                  />
                )}

                <section className="context-brief-card">
                  <div className="context-head">
                    <div>
                      <b>
                        {forceKit || pickedIdea.stage === "edit" ? (
                          <>
                            <Sparkles size={15} aria-hidden /> Duración final o detalles del corte (opcional)
                          </>
                        ) : effectiveMode === "questions" ? (
                          <>
                            <Brain size={15} aria-hidden /> ¿Qué tienes en mente hasta ahora? (opcional)
                          </>
                        ) : pickedIdea.stage === "premise" ? (
                          <>
                            <Sparkles size={15} aria-hidden /> ¿Cuál de los 3 caminos eliges (1, 2, 3 o mezcla)?
                          </>
                        ) : pickedIdea.stage === "script" || pickedIdea.stage === "rundown" ? (
                          <>
                            <Sparkles size={15} aria-hidden /> ¿Algún ajuste al guion o locación antes de la escaleta? (opcional)
                          </>
                        ) : (
                          <>
                            <Sparkles size={15} aria-hidden /> Agregar contexto por voz o texto (opcional)
                          </>
                        )}
                      </b>
                      <small>Se guarda en la semilla y el equipo interpreta cualquier error fonético del micrófono.</small>
                    </div>
                    <MicButton
                      label="Hablar"
                      onText={(spoken) => setContextText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                    />
                  </div>

                  {cleanStoredNote(pickedIdea.note) && (
                    <div className="context-saved-box">
                      <small>Nota ya guardada (el equipo ya la lee):</small>
                      <p>{cleanStoredNote(pickedIdea.note)}</p>
                    </div>
                  )}

                  {pickedIdea.questions && pickedIdea.questions.length > 0 ? (
                    <div className="context-guide" data-agent="true">
                      <span>
                        <HelpCircle size={13} aria-hidden />
                        Pregunta(s) para destrabarla:
                      </span>
                      <ul>
                        {pickedIdea.questions.map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    !forceKit && (
                      <details className="mini-guide-fold">
                        <summary>💡 Ver 3 preguntas guía por si no sabes qué contar</summary>
                        <ul>
                          {VOICE_CONTEXT_GUIDES.map((q, i) => (
                            <li key={i}>{q}</li>
                          ))}
                        </ul>
                      </details>
                    )
                  )}

                  <textarea
                    rows={5}
                    placeholder={
                      forceKit || pickedIdea.stage === "edit"
                        ? "Opcional: pega aquí cuánto duró el video editado o tus tiempos (.srt) para capítulos exactos..."
                        : effectiveMode === "questions"
                          ? "Opcional: di por voz qué te llamó la atención o por qué dudas de cómo enfocarla..."
                          : pickedIdea.stage === "premise"
                            ? "Ej: Me voy por el Camino 2, pero usando el gancho del Camino 1 y cerrando con..."
                            : "Habla tranquilo o escribe aquí hechos reales, anécdota o enfoque que quieras incluir..."
                    }
                    value={contextText}
                    onChange={(e) => setContextText(e.target.value)}
                  />
                </section>
              </div>
            ) : activePresetMeta ? (
              <div className="context-brief-wrap">
                <section className="preset-brief-card">
                  <div className="preset-brief-top">
                    <b>{activePresetMeta.title}</b>
                    <span>{activePresetMeta.cost}</span>
                  </div>
                  {presetTitle && <small className="preset-ref">Sobre: «{presetTitle}»</small>}
                  <p>{activePresetMeta.summary}</p>
                </section>

                <section className="context-brief-card">
                  <div className="context-head">
                    <div>
                      <b>{activePresetMeta.fieldLabel}</b>
                      <small>Habla natural: el equipo interpreta errores fonéticos del dictado por voz.</small>
                    </div>
                    <MicButton
                      label="Hablar"
                      onText={(spoken) => setNote((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                    />
                  </div>
                  <textarea
                    rows={5}
                    placeholder={activePresetMeta.placeholder}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </section>
              </div>
            ) : (
              <section className="context-brief-card">
                <div className="context-head">
                  <div>
                    <b>{exploring ? "¿Algún área que te dé curiosidad?" : "¿En qué quieres que se enfoquen hoy?"}</b>
                    <small>
                      {exploring
                        ? "Déjalo vacío para explorar libremente."
                        : "Déjalo vacío para seguir tu Misión #1, o dicta por voz lo que quieras trabajar."}
                    </small>
                  </div>
                  <MicButton
                    label="Hablar"
                    onText={(spoken) => setNote((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                  />
                </div>
                <textarea
                  rows={5}
                  placeholder="Escribe aquí o toca 'Hablar' para darle contexto al Showrunner..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </section>
            )}
          </Spend>
        ) : (
          <Loaded from={build}>
            {(b) =>
              b?.planning ? (
                <Spend label="¿Cuánto puede costar el plan como máximo?" suggested={2} question={(n) => `¿Dejar que el equipo planee ${topic} hasta por ${usd(n)}? No construye nada antes de tu aprobación.`} yes="Sí, arrancar" button="Empezar plan" warning={without(ready)} onSpend={startBuild(ready.publishing !== null)} />
              ) : (
                <Spend label="¿Cuánto puede costar este build como máximo?" question={(n) => `¿Dejar que el equipo haga ${topic} de principio a fin, hasta por ${usd(n)}?`} yes="Sí, arrancar" button="Iniciar equipo" warning={without(ready)} onSpend={startBuild(ready.publishing !== null)} />
              )
            }
          </Loaded>
        )
      }
    </WhenReady>
  );
}

export function Answer({ name, kind, approved }: { name: string; kind: "approve" | "change" | "more"; approved: boolean }) {
  const { act, back } = useOffice();
  const [note, setNote] = useState("");
  const ask = {
    approve: { label: "Anything to add, or answers to its questions?", hint: "Leave it empty to go with the plan and what it suggests.", question: (n: number) => `Approve the plan and let the team build ${name} for up to ${usd(n)}?`, yes: "Yes, build it", button: "Approve and build", suggested: undefined },
    change: { label: approved ? "What should change?" : "What should change in the plan?", hint: "Name everything at once. The team reads this as it is.", question: (n: number) => `Let the team ${approved ? "make these changes" : "change the plan"} for up to ${usd(n)}?`, yes: "Yes, go on", button: "Ask for the changes", suggested: approved ? 5 : 2 },
    more: { label: "Anything it should do first?", hint: "Leave it empty to let it go on where it stopped.", question: (n: number) => `Let the team ${approved ? "go on" : "go on planning"} for up to ${usd(n)}?`, yes: "Yes, go on", button: approved ? "Go on" : "Go on planning", suggested: approved ? 5 : 2 },
  }[kind];
  return (
    <WhenReady topic={name}>
      {(ready) => (
        <Spend
          label={kind === "approve" ? "How much may building it cost at most?" : "How much may that cost at most?"}
          suggested={ask.suggested}
          question={ask.question}
          yes={ask.yes}
          button={ask.button}
          missing={kind === "change" && !note.trim() ? "Say what should change first" : null}
          warning={without(ready)}
          onSpend={(amount, overDaily) => void act({ action: "answer", build: name, kind, note: note || undefined, usd: amount, overDaily, withoutPublishing: ready.publishing !== null }).then((ok) => ok || back())}
        >
          <TextField label={ask.label} hint={ask.hint} long={5} value={note} onChange={setNote} />
        </Spend>
      )}
    </WhenReady>
  );
}

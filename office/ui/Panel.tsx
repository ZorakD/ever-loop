import {
  Activity, BookMarked, Bot, Building2, CalendarClock, CalendarCheck, CirclePause, CirclePlay, ClipboardCheck, Compass, Cpu, DollarSign, Download, Eye, FileText, FlaskConical, FolderOpen, Hammer, HeartPulse, History, Home, KeyRound, Lightbulb, ListChecks,
  MapPin, MessageCircle, NotebookText, Monitor, MonitorPlay, OctagonX, PackageCheck, Palette, Plus, Presentation, RefreshCw, RotateCw, ScrollText, Search, Signpost, SquarePen, Timer, TrendingUp, TriangleAlert, Wrench,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { Change } from "../../src/anthropic/changes.ts";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import type { EnvKeyInfo, FeedItem, Role } from "../server/types.ts";
import { BOARDS, DESIGNS, STYLES, type BoardId } from "../world/designs.ts";
import { pictureAt, readList, readPage } from "./api.ts";
import { clock, day, Loaded, Menu, minutes, nameOf, Portrait, Prose, Sections, usd, useLoaded } from "./bits.tsx";
import { useOffice, type AppearanceTab, type OfficeTools, type View } from "./context.ts";
import { personNameEs, roleNameEs, t } from "./es.ts";
import { Choices, Confirm, Spend, TextField } from "./forms.tsx";
import { MicButton } from "./Mic.tsx";
import { Answer, BuildView, Builds, NewBuild, StartOn } from "./builds.tsx";
import { Computer } from "./Computer.tsx";
import { GoogleCalendarPanel } from "./GCal.tsx";
import { doingOf } from "./Office.tsx";
import { Picture } from "./Picture.tsx";
import { Preview } from "./Preview.tsx";
import { IdeaBank, PipelineCalendar } from "./Studio.tsx";
import { RoleSettingsBox, TeamConfig } from "./TeamConfig.tsx";

const WRAP_UP_USD = 2;

/** The same names as in the menus of the CLI, translated to Spanish. */
const TITLES: Partial<Record<View["at"], string>> = {
  message: "Mensaje",
  start: t(MENUS.start),
  "new-build": t(PLACES["build new"].label),
  continue: t(PLACES.continue.label),
  "continue-one": t(PLACES.continue.label),
  read: t(MENUS.read),
  updates: "Actualizaciones",
  board: "Tablero del estudio",
  appearance: "Apariencia y estética",
  log: t(PLACES.watch.label),
  sessions: "Todas las jornadas",
  session: t(MENUS.session),
  raise: "Subir el tope",
  "wrap-up": "Cerrar jornada",
  stop: t(PLACES.stop.label),
  builds: t(MENUS.builds),
  research: "Canales",
  ideas: t(PLACES.ideas.label),
  "idea-bank": "Banco de ideas",
  pipeline: "Pipeline y calendario",
  gcal: "Google Calendar (aislado)",
  topics: t(PLACES.topic.label),
  "new-topic": t(PLACES["topic new"].label),
  team: t(MENUS.team),
  "team-config": "Modelos y skills del equipo",
  keys: "Llaves y tokens",
  costs: t(PLACES.costs.label),
  rules: t(PLACES.rules.label),
  automatic: t(MENUS.automatic),
  "schedule-on": t(PLACES["schedule --apply"].label),
  tools: t(MENUS.tools),
  instructions: t(PLACES.prompt.label),
  notes: t(PLACES.memory.label),
  experiments: t(PLACES.experiments.label),
  direction: t(PLACES.steer.label),
  preview: t(PLACES.preview.label),
};

export function titleOf(view: View, { state }: OfficeTools): string {
  switch (view.at) {
    case "page":
      return view.title;
    case "person":
      return personNameEs(view.name);
    case "screen":
      return `Pantalla de ${personNameEs(view.name)}`;
    case "build":
    case "answer":
      return view.name;
    case "start-on":
      return view.topic === state.topic?.name ? t(PLACES.run.label) : view.topic === "exploration" ? t(PLACES.explore.label) : nameOf(view.topic);
    case "rules-of":
      return `Reglas: ${roleNameEs(view.role)}`;
    default:
      return TITLES[view.at] ?? "";
  }
}

export function Panel({ view }: { view: View }) {
  const { stage, state, session, go, act } = useOffice();
  const topic = state.topic?.name;
  const preview = session?.mode === "build" && { label: t(PLACES.preview.label), icon: MonitorPlay, about: session.running ? "La web hasta donde el equipo ha publicado." : "La web que hizo el equipo.", onChoose: () => go({ at: "preview", name: session.topic }) };
  const page = (title: string, query: Record<string, string>) => () => go({ at: "page", title, query });

  switch (view.at) {
    case "person":
      return <PersonView name={view.name} />;
    case "screen":
      return <Computer name={view.name} />;
    case "message":
      return <Message item={stage.history.find((f) => f.id === view.id) ?? stage.feed.find((f) => f.id === view.id)} />;
    case "page":
      return <PageView query={view.query} />;

    // Starting and continuing: go straight to starting on the active channel (1 click, zero extra menu)
    case "start":
      return topic !== undefined ? (
        <StartOn topic={topic} />
      ) : (
        <Menu
          entries={[
            { label: t(PLACES["topic new"].label), icon: Plus, about: "Crea primero un canal para poder iniciar una jornada.", onChoose: () => go({ at: "new-topic" }) },
          ]}
        />
      );
    case "start-on":
      return <StartOn topic={view.topic} initialNote={view.initialNote} />;
    case "new-build":
      return <NewBuild />;
    case "continue":
      return <SessionList continuable />;
    case "continue-one":
      return <Continue id={view.session} />;

    // Guiones y archivos: muestra directamente los documentos reales del canal + resúmenes e historial de sesiones
    case "read": {
      const activeNotesTopic = session?.topic ?? topic;
      return (
        <div className="vault-view">
          {session && (
            <>
              <h3 className="vault-section">Última jornada ({nameOf(session.topic)})</h3>
              <Menu
                entries={[
                  { label: t(PLACES.brief.label), icon: FileText, about: session.running ? "Lo que el equipo lleva hecho hasta ahora." : "Resumen ejecutivo de lo que entregó la última jornada.", onChoose: page("Brief", { name: "brief", session: session.id }) },
                  preview,
                  { label: "Conversación del equipo", icon: MessageCircle, about: "Lo que se dijeron entre ellos paso a paso.", onChoose: () => go({ at: "updates" }) },
                  { label: t(PLACES.watch.label), icon: ScrollText, about: "Registro técnico completo de la jornada.", onChoose: () => go({ at: "log" }) },
                ]}
              />
            </>
          )}
          {activeNotesTopic && (
            <>
              <h3 className="vault-section">Documentos de {nameOf(activeNotesTopic)}</h3>
              <Notes topic={activeNotesTopic} />
            </>
          )}
          <h3 className="vault-section">Historial y repeticiones 3D</h3>
          <Menu
            entries={[
              { label: "Todas las jornadas anteriores", icon: History, about: "Lee el brief de cualquier jornada pasada o vuelve a ver su repetición en la oficina 3D.", onChoose: () => go({ at: "sessions" }) },
            ]}
          />
        </div>
      );
    }
    case "updates":
      return <Updates />;
    case "board":
      return <BoardView />;
    case "appearance":
      return <Appearance tab={view.tab ?? "building"} />;
    case "log":
      return <Log />;
    case "notes":
      return <Notes topic={view.topic} />;
    case "sessions":
      return <SessionList />;

    // The running session
    case "session":
      return session?.running ? (
        <Menu
          entries={[
            preview,
            { label: "Subir el tope", hint: session.capUsd === null ? undefined : `Ahora ${usd(session.capUsd)}`, icon: TrendingUp, about: "Permite gastar un poco más en esta jornada. Tú eliges cuánto.", onChoose: () => go({ at: "raise" }) },
            { label: "Cerrar jornada (Wrap up)", icon: PackageCheck, about: "Sin trabajo nuevo: el equipo revisa lo que lleva, guarda memoria, escribe el brief y publica.", onChoose: () => go({ at: "wrap-up" }) },
            { label: t(PLACES.stop.label), icon: OctagonX, about: "Detener ya mismo. Puedes retomar el turno después.", onChoose: () => go({ at: "stop" }) },
          ]}
        />
      ) : (
        <p>La jornada ya terminó.</p>
      );
    case "raise":
      return <Raise />;
    case "wrap-up":
      return <WrapUp />;
    case "stop":
      return <Stop />;

    // Builds
    case "builds":
      return <Builds />;
    case "build":
      return <BuildView name={view.name} />;
    case "preview":
      return <Preview name={view.name} />;
    case "answer":
      return <Answer name={view.name} kind={view.kind} approved={view.approved} />;

    // Research / Channels (limpio para estudio audiovisual, sin ruido de GPUs ni experimentos técnicos)
    case "research":
      return (
        <Menu
          entries={[
            { label: t(PLACES.topic.label), hint: topic && `Activo: ${nameOf(topic)}`, icon: MapPin, about: "Cambia entre tus canales activos del estudio.", onChoose: () => go({ at: "topics" }) },
            topic !== undefined && { label: t(PLACES.steer.label), icon: Signpost, about: "Deja una prioridad fija para que el Showrunner la siga en las próximas sesiones.", onChoose: () => go({ at: "direction", topic }) },
            topic !== undefined && { label: t(PLACES.memory.label), icon: NotebookText, about: "Biblia editorial, estrategia, sinergias, premisas y guiones de este canal.", onChoose: () => go({ at: "notes", topic }) },
            topic !== undefined && { label: t(PLACES.report.label), icon: FileText, about: "Resumen general del estado y decisiones del canal en una página.", onChoose: page("Reporte", { name: "report", topic }) },
            { label: t(PLACES["topic new"].label), icon: Plus, about: "Crea un tercer canal o proyecto nuevo con su propia memoria.", onChoose: () => go({ at: "new-topic" }) },
          ]}
        />
      );
    case "ideas":
      return <Ideas />;
    case "idea-bank":
      return <IdeaBank initialIdeaId={view.ideaId} />;
    case "pipeline":
      return <PipelineCalendar />;
    case "gcal":
      return <GoogleCalendarPanel />;
    case "experiments":
      return <Experiments topic={view.topic} />;
    case "direction":
      return <Direction topic={view.topic} />;
    case "topics":
      return <Topics />;
    case "new-topic":
      return <NewTopic />;

    // Team and settings
    case "team": {
      const about = session?.running ? session.topic : topic;
      return (
        <Menu
          entries={[
            { label: "Apariencia y estética", icon: Palette, about: "Cambia el edificio exterior y su calle, el estilo de los personajes, el tablero y las lámparas de piso.", onChoose: () => go({ at: "appearance", tab: "building" }) },
            { label: "Google Calendar", icon: CalendarCheck, about: "Sincroniza tus fechas en un calendario secundario independiente sin tocar tus otros calendarios.", onChoose: () => go({ at: "gcal" }) },
            { label: "Llaves y tokens", icon: KeyRound, about: "Anthropic API key, GitHub token y Vercel token guardados localmente en .env.", onChoose: () => go({ at: "keys" }) },
            topic !== undefined && { label: "Modelos y skills del equipo", icon: Cpu, about: "Elige Haiku/Sonnet/Opus por agente (con precios) y activa entre los 25 skills (copywriting, edición, estrategia, etc.).", onChoose: () => go({ at: "team-config" }) },
            { label: t(PLACES.rules.label), icon: ListChecks, about: "Tus reglas fijas para cada rol (tono, tiempos, estilo, independencia).", onChoose: () => go({ at: "rules" }) },
            about !== undefined && { label: t(PLACES.provision.label), icon: RefreshCw, about: "Gratis ($0). Sube cambios de reglas, prompts o memoria inicial a tu cuenta de Anthropic.", onChoose: () => void act({ action: "update-team", topic: about }, "stay") },
            { label: t(PLACES.costs.label), icon: DollarSign, about: "Gasto acumulado frente a tus topes diario y mensual ($50).", onChoose: () => go({ at: "costs" }) },
            topic !== undefined && { label: t(MENUS.automatic), icon: CalendarClock, about: "Sesiones programadas sin ti. Apagadas por defecto.", onChoose: () => go({ at: "automatic" }) },
            { label: t(PLACES.doctor.label), icon: HeartPulse, about: "Revisa Node, llaves, configuración y tu repositorio de resultados.", onChoose: page(t(PLACES.doctor.label), { name: "doctor" }) },
            { label: t(MENUS.tools), icon: Wrench, about: "Herramientas avanzadas sobre el equipo, tu cuenta y este PC.", onChoose: () => go({ at: "tools" }) },
          ]}
        />
      );
    }
    case "keys":
      return <Keys />;
    case "team-config":
      return <TeamConfig />;
    case "costs":
      return <Costs />;
    case "rules":
      return <Rules />;
    case "rules-of":
      return <RulesOf role={view.role as Role} />;
    case "automatic":
      return (
        topic !== undefined && (
          <Menu
            entries={[
              { label: t(PLACES.schedule.label), icon: CalendarClock, about: "Cuándo correrían y cuánto podrían costar. No activa nada.", onChoose: page(t(PLACES.schedule.label), { name: "schedule", topic }) },
              { label: t(PLACES["schedule --apply"].label), icon: CalendarCheck, about: "Muestra el costo mensual máximo y pide confirmación.", onChoose: () => go({ at: "schedule-on", topic }) },
              state.topic!.paused
                ? { label: t(PLACES.resume.label), icon: CirclePlay, about: "Volver a permitir sesiones.", onChoose: () => go({ at: "topics" }) }
                : { label: t(PLACES.pause.label), icon: CirclePause, about: "Bloquea nuevas sesiones hasta que lo reanudes.", onChoose: () => void act({ action: "pause", topic, paused: true }, "stay") },
            ]}
          />
        )
      );
    case "schedule-on":
      return <ScheduleOn topic={view.topic} />;
    case "tools":
      return (
        <Menu
          entries={[
            { label: "Builds (programar apps/webs)", icon: Hammer, about: "Módulo opcional para construir páginas web o apps con código.", onChoose: () => go({ at: "builds" }) },
            { label: t(PLACES.status.label), icon: Activity, about: "IDs, presupuesto y sesiones recientes.", onChoose: page(t(PLACES.status.label), { name: "status" }) },
            { label: "Ver qué cambiaría una actualización", icon: ClipboardCheck, about: "Compara el equipo en Anthropic con tu configuración local. No cambia nada.", onChoose: page("Cambios pendientes", { name: "update-plan" }) },
            { label: t(PLACES.prompt.label), icon: BookMarked, about: "Instrucciones exactas que recibe cada agente.", onChoose: () => go({ at: "instructions" }) },
            { label: "Previsualizar una sesión (dry-run)", icon: Eye, about: "Muestra el request exacto sin enviarlo ni gastar nada.", onChoose: page("Dry-run, no enviado", { name: "preview" }) },
            { label: t(PLACES.agents.label), icon: Bot, about: "Todos los agentes creados en tu cuenta de Anthropic.", onChoose: page(t(PLACES.agents.label), { name: "agents" }) },
            { label: t(PLACES.login.label), icon: KeyRound, about: "Cómo se autentica EverLoop y si la conexión responde.", onChoose: page(t(PLACES.login.label), { name: "login" }) },
            { label: t(PLACES.init.label), icon: FolderOpen, about: "Carpetas y canales configurados en este PC.", onChoose: page(t(PLACES.init.label), { name: "init" }) },
            { label: t(PLACES.sync.label), icon: Download, about: "Descarga una copia local de la memoria y archivos generados.", onChoose: () => void act({ action: "sync" }, "stay") },
            { label: t(PLACES.providers.label), icon: Cpu, about: "Opciones de GPU (apagadas).", onChoose: page(t(PLACES.providers.label), { name: "providers" }) },
            { label: "Simular cola de GPU", icon: Search, about: "Simulación local gratis.", onChoose: page("Cola de GPU simulada", { name: "gpu-try" }) },
            { label: t(PLACES.schema.label), icon: SquarePen, about: "Solo para desarrollo técnico.", onChoose: () => void act({ action: "schema" }, "stay") },
          ]}
        />
      );
    case "instructions":
      return <Instructions />;
  }
}

// ---------------------------------------------------------------------------
// People and messages

const ROLE_JOBS: Record<Role, string> = {
  manager: "Coordina el pipeline, las fechas, tu ritmo de publicación y la estrategia entre canales.",
  researcher: "Verifica hechos reales, nombres exactos, fuentes y panorama de contenidos similares.",
  designer: "Desarrolla premisas con 3 caminos, 3 ganchos, dirección visual, thumbnails y escaleta.",
  developer: "Escribe y ejecuta código (solo para herramientas o builds técnicos).",
  tester: "Audita voz auténtica, estilo visual, tiempos por formato, 7 Pilares e independencia editorial.",
};

function PersonView({ name }: { name: string }) {
  const { stage, state, session, go, compose } = useOffice();
  const p = stage.people.find((x) => x.name === name);
  if (!p) return <p>{personNameEs(name)} no está en la sala en este momento.</p>;
  const mine = stage.history.filter((f) => f.who === name || f.to === name);
  const messages = mine.filter((f) => f.headline).toReversed();
  const steps = mine.filter((f) => f.step).slice(-15).toReversed();
  const picture = stage.pictures.get(name);
  return (
    <>
      <div className="person">
        <Portrait name={p.name} role={p.role} state={p.state} size={84} />
        <p>{ROLE_JOBS[p.role]}</p>
      </div>
      <p className="now" data-state={p.state}>
        {doingOf(p)}
      </p>
      <RoleSettingsBox role={p.role} />
      {(p.seconds !== null || p.costUsd !== null) && (
        <p>
          {p.seconds !== null && `${minutes(p.seconds * 1000)} de trabajo`}
          {p.costUsd !== null && ` · ${usd(p.costUsd)} acumulados`}
        </p>
      )}
      <button type="button" className="wide" onClick={() => go({ at: "screen", name })}>
        {picture && <Picture key={picture.id} as="desktop" src={pictureAt(stage.session!.id, picture.id)} alt="" />}
        <Monitor size={17} strokeWidth={1.8} aria-hidden />
        Abrir su computador
      </button>
      <button type="button" className="wide" onClick={() => go({ at: "rules-of", role: p.role })}>
        <ListChecks size={17} strokeWidth={1.8} aria-hidden />
        Ver o editar sus reglas
      </button>
      {session?.running && !stage.replay && (
        <button type="button" className="wide" onClick={compose}>
          {t(PLACES.tell.label)}
        </button>
      )}
      {messages.length > 0 && (
        <>
          <h3>Lo que dijo y escuchó</h3>
          <MessageList items={messages} timeZone={state.timeZone} onOpen={(id) => go({ at: "message", id })} />
        </>
      )}
      {steps.length > 0 && (
        <>
          <h3>Últimos pasos</h3>
          <ol className="steps">
            {steps.map((f) => (
              <li key={f.id}>
                <time>{clock(f.at, state.timeZone)}</time>
                <span>{f.text}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

function MessageList({ items, timeZone, onOpen }: { items: FeedItem[]; timeZone: string; onOpen(id: string): void }) {
  return (
      <ol className="messages">
      {items.map((f) => (
        <li key={f.id}>
          <button type="button" onClick={() => onOpen(f.id)}>
            <span>
              <b>{f.to ? `${personNameEs(f.who)} → ${personNameEs(f.to)}` : personNameEs(f.who)}</b>
              <time>{clock(f.at, timeZone)}</time>
            </span>
            {f.headline}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Message({ item }: { item: FeedItem | undefined }) {
  const { state } = useOffice();
  if (!item) return <p>Este mensaje ya no está aquí.</p>;
  return (
    <div className="said">
      <p className="from">
        <b>{item.to ? `${personNameEs(item.who)} → ${personNameEs(item.to)}` : personNameEs(item.who)}</b> · {clock(item.at, state.timeZone)}
      </p>
      <Prose>{item.text}</Prose>
    </div>
  );
}

function Updates() {
  const { stage, state, go } = useOffice();
  const items = stage.history.filter((f) => f.headline).toReversed();
  if (!items.length) return <p>El equipo todavía no ha enviado mensajes en esta jornada.</p>;
  return <MessageList items={items} timeZone={state.timeZone} onOpen={(id) => go({ at: "message", id })} />;
}

function Log() {
  const { stage, state, session } = useOffice();
  const [count, setCount] = useState(200);
  const items = stage.history.slice(-count).toReversed();
  return (
    <>
      {session && (
        <p>
          <a href={session.url} target="_blank" rel="noreferrer noopener">
            Abrir en la consola de Anthropic ↗
          </a>
        </p>
      )}
      <ol className="steps">
        {items.map((f) => (
          <li key={f.id} data-message={!f.step}>
            <time>{clock(f.at, state.timeZone)}</time>
            <span>
              <b>{f.to ? `${personNameEs(f.who)} → ${personNameEs(f.to)}` : personNameEs(f.who)}</b> {f.text}
            </span>
          </li>
        ))}
      </ol>
      {stage.history.length > count && (
        <button type="button" className="wide" onClick={() => setCount(count + 400)}>
          Mostrar pasos anteriores
        </button>
      )}
    </>
  );
}

export function SendButton({ label, missing }: { label: string; missing: string | null }) {
  const { busy } = useOffice();
  return (
    <button type="submit" className="primary wide" disabled={busy} aria-disabled={missing !== null}>
      {busy ? "Un momento" : (missing ?? label)}
    </button>
  );
}

// ---------------------------------------------------------------------------
// The session

function Raise() {
  const { session, act, back } = useOffice();
  const [note, setNote] = useState("");
  if (!session?.running) return <p>La jornada ya terminó.</p>;
  const cap = session.capUsd ?? 0;
  return (
    <Spend
      label={`¿Cuánto quieres subir el tope actual de ${usd(cap)}?`}
      suggested={2}
      already={Math.max(0, cap - (session.costUsd ?? 0))}
      about={(n) => `La jornada podrá gastar hasta ${usd(cap + n)} en total.`}
      question={(n) => `¿Permitir que esta jornada gaste hasta ${usd(cap + n)} en total?`}
      yes="Sí, subir tope"
      button="Subir el tope"
      onSpend={(n, overDaily) => void act({ action: "raise", session: session.id, usd: n, overDaily, note: note || undefined }).then((ok) => ok || back())}
    >
      <TextField label="¿Quieres decirle al Showrunner para qué es?" hint="Déjalo vacío si solo quieres subir el tope." long={3} value={note} onChange={setNote} />
    </Spend>
  );
}

function WrapUp() {
  const { session, act, back } = useOffice();
  if (!session?.running) return <p>La jornada ya terminó.</p>;
  return (
    <Confirm
      question={`¿Pedirle al equipo que cierre ya? Sin empezar tareas nuevas: revisa lo que lleva, guarda memoria, escribe el brief y publica resultados (puede usar hasta $${WRAP_UP_USD} más o menos si llega antes al tope).`}
      yes="Sí, cerrar y guardar"
      onNo={back}
      onYes={() => void act({ action: "wrap-up", session: session.id })}
    />
  );
}

function Stop() {
  const { session, act, back } = useOffice();
  if (!session?.running) return <p>La jornada ya terminó.</p>;
  return (
    <Confirm
      question="¿Detener a todo el equipo ahora mismo? Lo que ya guardaron en memoria se conserva y podrás retomar el turno después."
      yes="Sí, parar ahora"
      danger
      onNo={back}
      onYes={() => void act({ action: "stop", session: session.id })}
    />
  );
}

function SessionList({ continuable }: { continuable?: boolean }) {
  const { state, go, watch, busy } = useOffice();
  const rows = useLoaded(() => readList("sessions"), "sessions");
  const topic = state.topic?.name;
  return (
    <Loaded from={rows}>
      {(all) => {
        const list = continuable ? all.filter((s) => s.canContinue) : all;
        if (!list.length) {
          return (
            <div className="empty-cta">
              <p>{continuable ? "No hay ningún turno reciente pendiente por retomar (duran disponibles 7 días)." : "Todavía no has iniciado ninguna jornada con tus agentes. Tus $50 están intactos."}</p>
              <div className="buttons">
                <button type="button" className="primary" onClick={() => go({ at: "idea-bank" })}>
                  <Lightbulb size={15} aria-hidden />
                  Elegir una idea del Banco
                </button>
                {topic && (
                  <button type="button" onClick={() => go({ at: "start-on", topic })}>
                    Iniciar primera jornada
                  </button>
                )}
              </div>
            </div>
          );
        }
        return (
          <ul className="rows">
            {list.map((s) => (
              <li key={s.id}>
                <h3>{nameOf(s.topic)}</h3>
                <p>
                  {day(s.createdAt, state.timeZone)}, {clock(s.createdAt, state.timeZone)} · {s.costUsd === null ? "calculando costo" : usd(s.costUsd)}
                  {s.running && " · corriendo ahora"}
                </p>
                {s.summary && <p className="summary">{s.summary}</p>}
                <div className="buttons">
                  {continuable ? (
                    <button type="button" className="primary" onClick={() => go({ at: "continue-one", session: s.id })}>
                      Retomar turno
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={() => go({ at: "page", title: "Brief", query: { name: "brief", session: s.id } })}>
                        Leer el brief
                      </button>
                      <button type="button" disabled={busy} onClick={() => void watch(s.id)}>
                        {s.running ? "Ver desde el inicio" : "Ver repetición en 3D"}
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        );
      }}
    </Loaded>
  );
}

function ChangedSince({ changes, instead, onNew }: { changes: Change[]; instead: string; onNew: (() => void) | null }) {
  return (
    <section className="since">
      <h3>
        <TriangleAlert size={17} aria-hidden /> Este turno conserva el equipo anterior
      </h3>
      <p>Cambiaste estos ajustes después de iniciarlo, así que no aplican si lo retomas:</p>
      <ul>
        {changes.map((c) => (
          <li key={`${c.who} ${c.what}`}>
            {c.who && <b>{c.who}:</b>}
            {c.what}
          </li>
        ))}
      </ul>
      <p>{instead}</p>
      {onNew && (
        <div className="buttons">
          <button type="button" onClick={onNew}>
            Iniciar una jornada nueva con estos cambios
          </button>
        </div>
      )}
    </section>
  );
}

const BOARD_STYLES: ReadonlyArray<{ id: BoardId; title: string; about: string }> = [
  { id: "flaps", title: "Tablero mecánico (Split-Flap)", about: "Letras físicas giratorias estilo aeropuerto/estación con indicador ámbar cuando el equipo trabaja." },
  { id: "screen", title: "Pantalla moderna", about: "Pantalla panorámica oscura con línea de tiempo de la sesión y vista previa de imágenes." },
];

function BoardView() {
  const { boardLook, setBoardLook, go } = useOffice();
  return (
    <div className="board-panel">
      <div className="board-picker" role="radiogroup" aria-label="Estilo del tablero de pared">
        {BOARD_STYLES.map((b) => (
          <button
            type="button"
            key={b.id}
            className="board-option"
            aria-pressed={boardLook === b.id}
            onClick={() => setBoardLook(b.id)}
          >
            <b>{b.title}</b>
            <small>{b.about}</small>
          </button>
        ))}
      </div>
      <div className="buttons">
        <button type="button" onClick={() => go({ at: "pipeline" })}>
          Abrir Pipeline y calendario
        </button>
        <button type="button" onClick={() => go({ at: "appearance", tab: "board" })}>
          Apariencia y estética
        </button>
      </div>
      <h3>Anuncios del Showrunner</h3>
      <Updates />
    </div>
  );
}

function Looks<T extends string>({
  all,
  pictures,
  chosen,
  onChoose,
  label,
}: {
  all: Record<T, { name: string }>;
  pictures: string;
  chosen: T;
  onChoose(to: T): void;
  label: string;
}) {
  const name = useId();
  const [wanted, setWanted] = useState(chosen);
  useEffect(() => setWanted(chosen), [chosen]);
  useEffect(() => {
    if (wanted === chosen) return;
    const timer = setTimeout(() => onChoose(wanted), 40);
    return () => clearTimeout(timer);
  }, [wanted, chosen, onChoose]);
  return (
    <fieldset className="designs" aria-label={label}>
      {(Object.keys(all) as T[]).map((id) => (
        <label key={id} data-checked={id === wanted}>
          <input type="radio" name={name} checked={id === wanted} onChange={() => setWanted(id)} />
          <img src={`/${pictures}/${id}.jpg`} alt="" width={464} height={408} />
          <b>{all[id].name}</b>
        </label>
      ))}
    </fieldset>
  );
}

const APPEARANCE_TABS: Record<AppearanceTab, string> = {
  building: "Edificio",
  team: "Personajes",
  board: "Tablero",
};

function Appearance({ tab }: { tab: AppearanceTab }) {
  const { stage, design, setDesign, style, setStyle, boardLook, setBoardLook, showStreetInside, setShowStreetInside, swap } = useOffice();
  return (
    <div className="appearance-panel">
      <div className="tabs" role="group" aria-label="¿Qué parte quieres personalizar?">
        {(Object.keys(APPEARANCE_TABS) as AppearanceTab[]).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={id === tab}
            onClick={() => {
              if (id === "building") stage.setOutside(true);
              else if (stage.outside) stage.setOutside(false);
              swap({ at: "appearance", tab: id });
            }}
          >
            {APPEARANCE_TABS[id]}
          </button>
        ))}
      </div>

      {tab === "building" && (
        <div className="form">
          <button
            type="button"
            className="wide"
            onClick={() => stage.setOutside(!stage.outside)}
          >
            {stage.outside ? <Home size={16} strokeWidth={1.8} aria-hidden /> : <Building2 size={16} strokeWidth={1.8} aria-hidden />}
            {stage.outside ? "Volver adentro del estudio" : "Alejar cámara para ver edificio y carretera"}
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={showStreetInside}
              onChange={(e) => setShowStreetInside(e.target.checked)}
            />
            <span>Mostrar la calle y peatones alrededor mientras trabajo adentro (apagado = máximo rendimiento)</span>
          </label>
        </div>
      )}

      {tab === "building" ? (
        <Looks key={tab} all={DESIGNS} pictures="buildings" chosen={design} onChoose={(to) => (stage.setOutside(true), setDesign(to))} label="Estilo del edificio y exterior" />
      ) : tab === "team" ? (
        <Looks key={tab} all={STYLES} pictures="people" chosen={style} onChoose={(to) => (stage.setOutside(false), setStyle(to))} label="Estilo de los personajes" />
      ) : (
        <Looks key={tab} all={BOARDS} pictures="boards" chosen={boardLook} onChoose={(to) => (stage.setOutside(false), setBoardLook(to))} label="Estilo del tablero en la pared" />
      )}
    </div>
  );
}

function Continue({ id }: { id: string }) {
  const { state, act, back, go: open } = useOffice();
  const [what, setWhat] = useState<"finish" | "go on">("finish");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const found = useLoaded(async () => {
    const s = (await readList("sessions")).find((x) => x.id === id);
    if (!s) throw new Error("Ese turno ya no aparece en la lista.");
    const [ready, builds, changes] = await Promise.all([
      readList("ready", { topic: s.topic }),
      readList("builds"),
      readList("changes", { topic: s.topic, session: id }).catch(() => [] as Change[]),
    ]);
    const build = builds.find((b) => b.name === s.topic) ?? null;
    return { s, ready, changes, build, beside: s.topic === "exploration" || build !== null };
  }, id);
  return (
    <Loaded from={found}>
      {({ s, ready, changes, beside }) => {
        if (ready.running) return <p>Ya hay una jornada corriendo en este momento (solo corre una a la vez).</p>;
        const which = `el turno del ${day(s.createdAt, state.timeZone)} en ${nameOf(s.topic)}`;
        const switches = !beside && s.topic !== state.topic?.name;
        const extra = [
          changes.length > 0 && "Seguirá sin los cambios de modelos/skills que hiciste después.",
          switches && `Esto también cambiará tu canal activo a ${nameOf(s.topic)}.`,
          ready.scheduledUsd !== null && `Sus jornadas programadas volverán a quedar activas, hasta ${usd(ready.scheduledUsd)} cada una.`,
        ].filter(Boolean).join(" ") || null;
        const over = WRAP_UP_USD > (state.money?.leftTodayUsd ?? 0);
        const go = (usdMore: number, overDaily: boolean) => void act({ action: "continue", session: id, wrapUp: what === "finish", note: what === "go on" ? note || undefined : undefined, usd: usdMore, overDaily }).then((ok) => ok || back());
        if (asking) {
          return (
            <Confirm
              question={[`¿Dejar que ${which} cierre y publique, por hasta ${usd(WRAP_UP_USD)}?`, over && `Hoy podría llegar a ${usd(state.money!.todayUsd + WRAP_UP_USD)}, por encima de tu límite diario de ${usd(state.money!.dailyUsd)}.`, extra].filter(Boolean).join(" ")}
              yes={over ? "Sí, retomarlo superando el tope de hoy" : "Sí, retomarlo"}
              onNo={() => setAsking(false)}
              onYes={() => go(WRAP_UP_USD, over)}
            />
          );
        }
        const choice = (
          <>
            {changes.length > 0 && (
              <ChangedSince
                changes={changes}
                instead={switches ? `Para usarlos, cambia primero al canal ${nameOf(s.topic)} e inicia una jornada nueva.` : "Una jornada nueva sí aplicará todos estos cambios (arrancando desde la memoria y notas guardadas del canal)."}
                onNew={switches ? null : () => open({ at: "start-on", topic: s.topic })}
              />
            )}
            <Choices
              label={`¿Qué quieres hacer con ${which}?`}
              value={what}
              onChange={setWhat}
              options={[
                { value: "finish", label: "Cerrar y guardar (Wrap up)", about: `Revisar lo hecho, escribir el brief y publicar. Hasta $${WRAP_UP_USD}` },
                { value: "go on", label: "Seguir trabajando donde quedó", about: "Tú eliges cuánto presupuesto extra darle" },
              ]}
            />
          </>
        );
        if (what === "finish") {
          return (
            <div className="form">
              {choice}
              <button type="button" className="primary wide" onClick={() => setAsking(true)}>
                Retomar turno
              </button>
            </div>
          );
        }
        return (
          <Spend label="¿Cuánto presupuesto adicional puede usar?" suggested={2} question={(n) => `¿Retomar ${which} con hasta ${usd(n)} adicionales?`} yes="Sí, retomarlo" button="Retomar turno" warning={extra} onSpend={go}>
            {choice}
            <TextField label="¿Qué quieres que haga ahora?" hint="Déjalo vacío para que retome justo donde iba." long={4} value={note} onChange={setNote} />
          </Spend>
        );
      }}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------
// Texts

function PageView({ query }: { query: Record<string, string> }) {
  const page = useLoaded(() => readPage(query), JSON.stringify(query));
  return <Loaded from={page}>{(p) => (p.kind === "markdown" ? <Prose>{p.text}</Prose> : <pre tabIndex={0}>{p.text}</pre>)}</Loaded>;
}

function Notes({ topic }: { topic: string }) {
  const { go } = useOffice();
  const notes = useLoaded(() => readList("notes", { topic }), topic);
  return (
    <Loaded from={notes}>
      {(files) => (files.length ? <Menu entries={files.map((f) => ({ label: f.path.slice(1), about: f.about || undefined, onChoose: () => go({ at: "page", title: f.path.slice(1), query: { name: "note", topic, path: f.path } }) }))} /> : <p>The team has no notes yet.</p>)}
    </Loaded>
  );
}

function Instructions() {
  const { go } = useOffice();
  const roles = useLoaded(() => readList("roles"), "roles");
  return <Loaded from={roles}>{(list) => <Menu entries={list.map((role) => ({ label: roleNameEs(role), about: ROLE_JOBS[role], onChoose: () => go({ at: "page", title: `Instrucciones: ${roleNameEs(role)}`, query: { name: "instructions", role } }) }))} />}</Loaded>;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------
// Research

function Ideas() {
  const ideas = useLoaded(() => readList("ideas"), "ideas");
  return (
    <Loaded from={ideas}>
      {({ ideas: list, problem }) => (
        <>
          {problem && <p className="note">{problem}</p>}
          {!list.length && !problem && <p>There are no ideas yet. "{PLACES.explore.label}" starts a session that searches for some.</p>}
          {list.map((idea) => (
            <Idea key={idea.id} idea={idea} again={ideas.again} />
          ))}
        </>
      )}
    </Loaded>
  );
}

type IdeaOf = Awaited<ReturnType<typeof readList<"ideas">>>["ideas"][number];

function Idea({ idea, again }: { idea: IdeaOf; again(): void }) {
  const { act, busy } = useOffice();
  const [saying, setSaying] = useState<"more" | "no" | null>(null);
  const [note, setNote] = useState("");
  const mark = async (verdict: "more" | "no" | null) => {
    if (!(await act({ action: "mark-idea", id: idea.id, verdict, note: note || undefined }, "stay"))) return;
    setSaying(null);
    setNote("");
    again();
  };
  return (
    <article className="idea" data-unwanted={idea.mark?.verdict === "no"}>
      <h3>{idea.title}</h3>
      <p>
        <b>{idea.score} of 10</b>. {idea.facts}
      </p>
      {idea.mark && (
        <p className="mark">
          You said: {idea.mark.verdict === "more" ? "more like this" : "not for me"}
          {idea.mark.note && `. ${idea.mark.note}`}
        </p>
      )}
      <Sections sections={idea.sections} />
      {idea.sources.length > 0 && (
        <ul className="sources">
          {idea.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      {saying ? (
        <form className="form" onSubmit={(e) => (e.preventDefault(), void mark(saying))}>
          <TextField label={saying === "more" ? "What do you like about it?" : "What is wrong with it?"} hint="The team reads this. Leave it empty if there is nothing to add." long={2} value={note} onChange={setNote} />
          <div className="buttons">
            <button type="button" onClick={() => setSaying(null)}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {saying === "more" ? "Save: more like this" : "Save: not for me"}
            </button>
          </div>
        </form>
      ) : (
        <div className="buttons">
          <button type="button" onClick={() => setSaying("more")}>
            More like this
          </button>
          <button type="button" onClick={() => setSaying("no")}>
            Not for me
          </button>
          {idea.mark && (
            <button type="button" disabled={busy} onClick={() => void mark(null)}>
              Remove my mark
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void act({ action: "idea-to-topic", id: idea.id }, "stay")}>
            Make it a topic
          </button>
        </div>
      )}
    </article>
  );
}

function Experiments({ topic }: { topic: string }) {
  const { go } = useOffice();
  const ledger = useLoaded(() => readList("experiments", { topic }), topic);
  return (
    <Loaded from={ledger}>
      {({ records, unreadable }) =>
        !records.length && !unreadable ? (
          <p>No experiments yet.</p>
        ) : (
          <Menu
            entries={[
              ...records.map((r) => ({ label: r.id, hint: capitalized(r.verdict.replaceAll("_", " ")), about: r.question, onChoose: () => go({ at: "page", title: r.id, query: { name: "experiment", topic, id: r.id } }) })),
              { label: "All, with checks", icon: ClipboardCheck, hint: unreadable ? `${unreadable} cannot be read` : undefined, about: "Whether every record is complete and unchanged", onChoose: () => go({ at: "page", title: "All experiments", query: { name: "audit", topic } }) },
            ]}
          />
        )
      }
    </Loaded>
  );
}

function Direction({ topic }: { topic: string }) {
  const { act } = useOffice();
  const [text, setText] = useState("");
  const direction = useLoaded(() => readPage({ name: "direction", topic }), topic);
  return (
    <>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void act({ action: "steer", topic, text }, "stay").then((ok) => ok && (setText(""), direction.again()));
        }}
      >
        <TextField label="¿En qué deben enfocarse las próximas sesiones?" hint="Se mantiene activo hasta que lo cambies. Si ya hay una sesión corriendo, escríbelo abajo." long={4} value={text} onChange={setText} />
        <div className="buttons">
          <MicButton label="Dictar dirección por voz" onText={(spoken) => setText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))} />
        </div>
        <SendButton label="Guardar dirección" missing={text.trim() ? null : "Escríbelo primero"} />
      </form>
      <h3>Dirección actual</h3>
      <Loaded from={direction}>{(p) => <Prose>{p.text}</Prose>}</Loaded>
    </>
  );
}

function Topics() {
  const { act, busy } = useOffice();
  const topics = useLoaded(async () => Promise.all((await readList("topics")).map(async (t) => ({ ...t, scheduledUsd: t.active ? null : await readList("ready", { topic: t.name }).then((r) => r.scheduledUsd, () => null) }))), "topics");
  const { state } = useOffice();
  const [asking, setAsking] = useState<{ name: string; usd: number } | null>(null);
  const change = (name: string) => void act({ action: "switch-topic", topic: name });
  if (asking) return <Confirm question={`${asking.name} tiene sesiones automáticas que volverán a correr al cambiar: hasta ${usd(asking.usd)} cada una.`} yes="Cambiar y permitirlas" onNo={() => setAsking(null)} onYes={() => change(asking.name)} />;
  return (
    <Loaded from={topics}>
      {(list) => (
        <ul className="rows">
          {list.map((item) => (
            <li key={item.name}>
              <h3>{item.title}</h3>
              <p>{item.name}</p>
              <div className="buttons">
                {item.active && !state.topic?.paused ? (
                  <p>Canal activo en este momento.</p>
                ) : (
                  <button type="button" disabled={busy} onClick={() => (item.scheduledUsd ? setAsking({ name: item.name, usd: item.scheduledUsd }) : item.active ? void act({ action: "pause", topic: item.name, paused: false }) : change(item.name))}>
                    {item.active ? t(PLACES.resume.label) : "Cambiar a este canal"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}

function NewTopic() {
  const { act } = useOffice();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const missing = !/^[a-z][a-z0-9-]+$/.test(name) ? "Escribe primero un nombre corto" : goal.trim().length < 20 ? "Describe el objetivo en una o dos frases" : null;
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), missing || void act({ action: "new-topic", name, goal }))}>
      <TextField label="Nombre corto del canal" hint="Minúsculas, números y guiones." placeholder="mi-podcast" value={name} onChange={(v) => setName(asName(v))} />
      <TextField label="¿De qué trata este canal y qué objetivo tiene?" hint="Una o dos frases claras. El equipo trabajará bajo esa brújula." long={5} value={goal} onChange={setGoal} />
      <SendButton label="Crear canal" missing={missing} />
    </form>
  );
}

/** What was typed, as a name. */
export const asName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 48);

// ---------------------------------------------------------------------------
// Team and settings

function Costs() {
  const { state, go } = useOffice();
  const { money } = state;
  const rows = useLoaded(() => readList("sessions"), "sessions");
  return (
    <>
      {money && (
        <table className="amounts-table">
          <tbody>
            {([
              ["Hoy", money.todayUsd, money.dailyUsd],
              ["Este mes", money.monthUsd, money.monthlyUsd],
            ] as const).map(([when, spent, limit]) => (
              <tr key={when} data-over={spent > limit}>
                <th scope="row">{when}</th>
                <td>
                  <b>{usd(spent)}</b> de {usd(limit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Por jornada</h3>
      <Loaded from={rows}>
        {(list) => (
          <table className="amounts-table">
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    {nameOf(s.topic)}
                    <small>
                      {day(s.createdAt, state.timeZone)}, {clock(s.createdAt, state.timeZone)}
                      {s.running && ", corriendo ahora"}
                    </small>
                  </th>
                  <td>
                    <b>{s.costUsd === null ? "Aún sin dato" : usd(s.costUsd)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Loaded>
      <button type="button" className="wide" onClick={() => go({ at: "page", title: "Límites y detalles", query: { name: "costs" } })}>
        Límites y detalles
      </button>
    </>
  );
}

function Rules() {
  const { go } = useOffice();
  const rules = useLoaded(() => readList("rules"), "rules");
  return (
    <Loaded from={rules}>
      {(list) => <Menu entries={list.map((r) => ({ label: roleNameEs(r.role), hint: r.rules.length ? `${r.rules.length} regla${r.rules.length === 1 ? "" : "s"} tuya${r.rules.length === 1 ? "" : "s"}` : "Sin reglas aún", about: ROLE_JOBS[r.role], onChoose: () => go({ at: "rules-of", role: r.role }) }))} />}
    </Loaded>
  );
}

function RulesOf({ role }: { role: Role }) {
  const { act, busy } = useOffice();
  const [text, setText] = useState("");
  const [removing, setRemoving] = useState<number | null>(null);
  const rules = useLoaded(async () => (await readList("rules")).find((r) => r.role === role)!, role);
  return (
    <Loaded from={rules}>
      {({ rules: list }) => (
        <>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void act({ action: "add-rule", role, text }, "stay").then((ok) => ok && (setText(""), rules.again()));
            }}
          >
            <TextField label={`¿Qué debe hacer siempre (o nunca) ${roleNameEs(role)}?`} hint="Una regla a la vez, en tus propias palabras." long={3} value={text} onChange={setText} />
            <SendButton label="Agregar regla" missing={text.trim() ? null : "Escribe la regla primero"} />
          </form>
          <ol className="rules">
            {list.map((rule, i) => (
              <li key={rule}>
                <p>{rule}</p>
                {removing === i ? (
                  <Confirm question="¿Eliminar esta regla?" yes="Sí, eliminar" no="Conservar" onNo={() => setRemoving(null)} onYes={() => void act({ action: "remove-rule", role, index: i, rule }, "stay").then(() => (setRemoving(null), rules.again()))} />
                ) : (
                  <button type="button" onClick={() => setRemoving(i)}>
                    Eliminar
                  </button>
                )}
              </li>
            ))}
          </ol>
          <button type="button" disabled={busy} className="wide" onClick={() => void act({ action: "open-rules", role }, "stay")}>
            Abrir archivo de reglas
          </button>
        </>
      )}
    </Loaded>
  );
}

function ScheduleOn({ topic }: { topic: string }) {
  const { act, back } = useOffice();
  const plan = useLoaded(() => readList("schedule", { topic }), topic);
  return (
    <Loaded from={plan}>
      {(p) =>
        p.errors.length || !p.enabled ? (
          <>
            <p>They cannot be turned on yet:</p>
            <ul className="problems">
              {!p.enabled && <li>Automatic sessions are switched off in topics/{topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file.</li>}
              {p.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </>
        ) : (
          <Confirm question={`Let sessions start by themselves ("${p.cron}", ${p.timezone})? They can spend up to ${usd(p.monthlyUsd)} a month, until you pause the topic.`} yes="Yes, turn them on" onNo={back} onYes={() => void act({ action: "schedule-on", topic })} />
        )
      }
    </Loaded>
  );
}

function Keys() {
  const { state, go, act, busy } = useOffice();
  const env = useLoaded(() => readList("env"), "env");
  const [confirmRestore, setConfirmRestore] = useState(false);
  const vault = state.vault;

  return (
    <>
      {vault?.needsRestore && (
        <section className="vault-card" data-urgent="true">
          <h3>Restaurar tu estudio desde GitHub privado</h3>
          <p>
            Detectamos una instalación limpia sin tus canales, banco de ideas ni reglas locales.{" "}
            {vault.hasToken ? (
              <>
                Tu token ya está activo: dale clic abajo para descargar tu respaldo desde <code>{vault.repoSlug}</code>.
              </>
            ) : (
              <>
                Pega abajo tu <b>GitHub token</b> (<code>{vault.tokenEnv}</code>) con acceso a <code>{vault.repoSlug}</code> y al darle a <b>Guardar</b> se restaurarán solos todos tus canales, ideas, reglas y Biblia conceptual.
              </>
            )}
          </p>
          {vault.hasToken && (
            <div className="buttons">
              <button type="button" className="primary" disabled={busy} onClick={() => void act({ action: "restore-vault" }, "stay")}>
                <Download size={14} aria-hidden />
                {busy ? "Restaurando..." : "Restaurar estudio ahora"}
              </button>
            </div>
          )}
        </section>
      )}
      <p className="note">Guardado localmente en .env (ignorado por Git). Los secretos nunca vuelven completos al navegador después de guardarlos.</p>
      <Loaded from={env}>
        {(items) => (
          <ul className="rows keys-list">
            {items.map((item) => (
              <KeyRow
                key={item.name}
                item={item}
                again={env.again}
                autoEdit={Boolean(vault?.needsRestore && !vault.hasToken && item.name === vault.tokenEnv && item.source === "missing")}
              />
            ))}
          </ul>
        )}
      </Loaded>
      {vault && !vault.needsRestore && (
        <section className="vault-card">
          <h3>Bóveda privada en GitHub ({vault.repoSlug})</h3>
          <p>
            Tus ideas, canales, reglas y Biblia conceptual se respaldan automáticamente en <code>private-studio-backup/</code> dentro de tu repositorio privado cada vez que haces cambios (nunca en el fork público).
          </p>
          {confirmRestore ? (
            <Confirm
              question={`¿Restaurar desde ${vault.repoSlug} y sobrescribir tus archivos locales con el último respaldo privado?`}
              yes="Sí, restaurar respaldo"
              no="Cancelar"
              onNo={() => setConfirmRestore(false)}
              onYes={() => void act({ action: "restore-vault" }, "stay").then(() => setConfirmRestore(false))}
            />
          ) : (
            <div className="buttons">
              <button type="button" disabled={busy || !vault.hasToken} onClick={() => void act({ action: "backup-vault" }, "stay")}>
                <RefreshCw size={14} aria-hidden />
                {busy ? "Sincronizando..." : "Respaldar ahora"}
              </button>
              <button type="button" disabled={busy || !vault.hasToken} onClick={() => setConfirmRestore(true)}>
                <Download size={14} aria-hidden />
                Restaurar desde GitHub
              </button>
            </div>
          )}
        </section>
      )}
      <button type="button" className="wide" onClick={() => go({ at: "page", title: t(PLACES.doctor.label), query: { name: "doctor" } })}>
        {t(PLACES.doctor.label)}
      </button>
    </>
  );
}

function keyStatusText(item: EnvKeyInfo): string {
  switch (item.source) {
    case "file":
      return item.preview ? `Guardada en .env (${item.preview})` : "Guardada en .env";
    case "shell":
      return `${item.preview ? `Activa en el sistema (${item.preview})` : "Activa en el sistema"}${item.inFile ? " · también en .env" : ""}`;
    case "profile":
      return "Conectada vía ant auth login";
    case "missing":
      return item.required ? "Sin configurar (necesaria para iniciar jornadas)" : "Sin configurar";
  }
}

function KeyRow({ item, again, autoEdit = false }: { item: EnvKeyInfo; again(): void; autoEdit?: boolean }) {
  const { act, busy } = useOffice();
  const [editing, setEditing] = useState(autoEdit);
  const [removing, setRemoving] = useState(false);
  const [value, setValue] = useState("");
  const [reveal, setReveal] = useState(false);

  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (await act({ action: "set-env", name: item.name, value: trimmed }, "stay")) {
      setValue("");
      setReveal(false);
      setEditing(false);
      again();
    }
  };

  const remove = async () => {
    if (await act({ action: "clear-env", name: item.name }, "stay")) {
      setRemoving(false);
      again();
    }
  };

  return (
    <li className="key-row" data-missing={item.source === "missing" && item.required}>
      <h3>{item.label}</h3>
      <p className="key-meta">
        <code>{item.name}</code>
        <span>{keyStatusText(item)}</span>
      </p>
      <p>{item.about}</p>
      {item.helpUrl && item.helpLabel && (
        <p>
          <a href={item.helpUrl} target="_blank" rel="noreferrer noopener">
            {item.helpLabel}
          </a>
        </p>
      )}
      {removing ? (
        <Confirm question={`¿Eliminar ${item.name} de .env?`} yes="Sí, eliminar" no="Conservar" danger onNo={() => setRemoving(false)} onYes={() => void remove()} />
      ) : editing ? (
        <form
          className="form key-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="field">
            <label htmlFor={`env-${item.name}`}>{item.inFile ? `Nuevo valor para ${item.name}` : `Valor para ${item.name}`}</label>
            <div className="key-input">
              <input
                id={`env-${item.name}`}
                type={item.secret && !reveal ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                placeholder={item.placeholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              {item.secret && (
                <button type="button" onClick={() => setReveal((r) => !r)}>
                  {reveal ? "Ocultar" : "Ver"}
                </button>
              )}
            </div>
          </div>
          <div className="buttons">
            <button
              type="button"
              onClick={() => {
                setValue("");
                setReveal(false);
                setEditing(false);
              }}
            >
              Cancelar
            </button>
            <button type="submit" className="primary" disabled={busy || !value.trim()}>
              {busy ? "Un momento" : "Guardar"}
            </button>
          </div>
        </form>
      ) : (
        <div className="buttons">
          <button type="button" disabled={busy} onClick={() => setEditing(true)}>
            {item.inFile ? "Reemplazar" : "Agregar"}
          </button>
          {item.inFile && (
            <button type="button" disabled={busy} onClick={() => setRemoving(true)}>
              Eliminar
            </button>
          )}
        </div>
      )}
    </li>
  );
}

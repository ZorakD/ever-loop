import { FileText, FolderOpen, FolderPlus, MonitorPlay, NotebookText, Plus, ScrollText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { PLACES } from "../../src/cli/live/menu.ts";
import type { Ready } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, Menu, nameOf, Prose, Sections, usd, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { t } from "./es.ts";
import { Choices, Spend, TextField } from "./forms.tsx";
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
    goal.trim().length < 20 ? "Describe the job first"
    : !/^[a-z][a-z0-9-]+$/.test(name) ? "Give it a short name first"
    : place === "own" && !repository.trim() ? "Enter the address of the repository first"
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

export function StartOn({ topic, initialNote }: { topic: string; initialNote?: string }) {
  const { state, act, back } = useOffice();
  const [note, setNote] = useState(initialNote ?? "");
  const exploring = topic === "exploration";
  const research = topic === state.topic?.name;
  const build = useLoaded(async () => (exploring || research ? null : { planning: (await readList("build", { of: topic })).needsApproval }), topic);
  const start = (withoutPublishing: boolean) => (amount: number, overDaily: boolean) =>
    void act({ action: "start", topic, usd: amount, overDaily, withoutPublishing, note: note ? (exploring ? `Look in this area: ${note}` : note) : undefined }).then((ok) => ok || back());
  return (
    <WhenReady topic={topic}>
      {(ready) =>
        exploring || research ? (
          <Spend label="¿Cuánto puede gastar esta jornada como máximo?" suggested={2} question={(n) => `¿Iniciar una jornada en ${nameOf(topic)} con tope de ${usd(n)}?`} yes="Sí, arrancar" button="Iniciar jornada" warning={without(ready)} onSpend={start(ready.publishing !== null)}>
            <TextField label={exploring ? "¿Algún área que te dé curiosidad?" : "¿En qué quieres que se enfoquen hoy?"} hint={exploring ? "Déjalo vacío para explorar libremente." : "Déjalo vacío para seguir el pipeline y tu dirección actual."} long={3} value={note} onChange={setNote} />
          </Spend>
        ) : (
          <Loaded from={build}>
            {(b) =>
              b?.planning ? (
                <Spend label="¿Cuánto puede costar el plan como máximo?" suggested={2} question={(n) => `¿Dejar que el equipo planee ${topic} hasta por ${usd(n)}? No construye nada antes de tu aprobación.`} yes="Sí, arrancar" button="Empezar plan" warning={without(ready)} onSpend={start(ready.publishing !== null)} />
              ) : (
                <Spend label="¿Cuánto puede costar este build como máximo?" question={(n) => `¿Dejar que el equipo haga ${topic} de principio a fin, hasta por ${usd(n)}?`} yes="Sí, arrancar" button="Iniciar equipo" warning={without(ready)} onSpend={start(ready.publishing !== null)} />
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

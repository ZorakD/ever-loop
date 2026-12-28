import { AppWindow, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ScreenItem } from "../server/types.ts";
import { boxOf, firstDesk, frontOf, inside, moved, nextTo, programOf, PROGRAMS, pulled, sideBySide, SMALL, type Box, type Desk, type Move, type ProgramId, type Shows, type Size, type Win } from "../world/computer.ts";
import { pictureAt } from "./api.ts";
import { clock, useSize } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { personNameEs } from "./es.ts";
import type { Taken } from "./Picture.tsx";
import { fileName, Files, History, Pictures, Shown, Terminal, Thumb, type Known } from "./programs.tsx";

/** Someone's workstation PC (Windows / Linux style): movable windows, desktop shortcuts, Start menu, and bottom taskbar. */

/** Every computer as the owner left it, for as long as the page is open. */
const left = new Map<string, Desk>();

export function Computer({ name }: { name: string }) {
  const { stage } = useOffice();
  const key = `${stage.session?.id} ${name}`;
  return <Desktop key={key} id={key} name={name} />;
}

/** What is above and inside a window. */
interface Content {
  title: string;
  about?: string;
  newer?: { label: string; go(): void };
  older?: { label: string; go(): void };
  /** Puts what is shown into a window of its own. */
  take?(from: Element): void;
  /** Where the picture is, as large as it is. */
  link?: string;
  body: ReactNode;
}

function Desktop({ id, name }: { id: string; name: string }) {
  const { stage, state } = useOffice();
  const items = useSame(stage.screenOf(name));
  const of = useMemo(() => Object.fromEntries(PROGRAMS.map((p) => [p.id, items.filter((i) => i.kind === p.kind)])) as Record<ProgramId, ScreenItem[]>, [items]);
  const role = stage.people.find((p) => p.name === name)?.role;

  const [touched, setTouched] = useState<Desk | null>(() => left.get(id) ?? null);
  const [startOpen, setStartOpen] = useState(false);
  const first = useMemo(() => firstDesk(items, role), [items, role]);
  /** Until the owner does something, it shows what is new. */
  const desk = touched ?? first;
  const latest = useRef(first);
  latest.current = first;
  const move = useCallback((m: Move) => setTouched((before) => moved(before ?? latest.current, m)), []);
  useEffect(() => void (touched && left.set(id, touched)), [id, touched]);

  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const size = useSize(area);
  /** Taskbar buttons of programs and popped-out windows, by window id. */
  const buttons = useRef(new Map<string, HTMLElement>());
  /** From where the next window comes. */
  const origin = useRef<DOMRect | null>(null);
  const open = useCallback((shows: Shows, from: Element) => {
    origin.current = from.getBoundingClientRect();
    move({ do: "open", shows });
  }, []);
  const take = useCallback((item: ScreenItem, { size: picture, nth }: Taken, from: Element) => open({ program: PROGRAMS.find((p) => p.kind === item.kind)!.id, item: item.id, picture, nth }, from), []);
  const choose = useMemo(() => Object.fromEntries(PROGRAMS.map((p) => [p.id, (i: ScreenItem) => move({ do: "choose", id: p.id, item: i.id === of[p.id][0]?.id ? undefined : i.id })])) as Record<ProgramId, (i: ScreenItem) => void>, [of]);
  /** How large each picture is, and how many are on it when it is a sheet. */
  const [known, setKnown] = useState<ReadonlyMap<string, { size: Taken["size"]; many: number }>>(new Map());
  const learn = useCallback<Known>((item, s, many) => setKnown((before) => (before.has(item.id) ? before : new Map(before).set(item.id, { size: s, many }))), []);

  /** Null when it is about something that is not there at this moment of a session watched again. */
  const contentOf = (win: Win): Content | null => {
    const { program } = win;
    const list = of[program];
    const shown = list.find((i) => i.id === (win.item ?? win.chosen)) ?? (win.item === undefined ? list[0] : undefined);
    if (win.item !== undefined && !shown) return null;
    if (!shown) return { title: programOf(program).name, body: <p className="empty">{EMPTY[program].replace("*", personNameEs(name))}</p> };
    if (program === "terminal") return { title: `Terminal — ${personNameEs(name).toLowerCase()}@everloop`, body: <Terminal items={list} /> };
    if (program === "browser") return { title: "Navegador Web", body: <History items={list} /> };

    const turn = (to: Shows) => size && move({ do: "turn", id: win.id, shows: to, box: boxOf(win, size) });
    const show = (i: ScreenItem) => (win.item === undefined ? choose[program](i) : turn({ program, item: i.id, picture: known.get(i.id)?.size }));
    const about = clock(shown.at, state.timeZone);
    if (program === "files") {
      const { newer, older } = nextTo(list.filter((i) => i.title === shown.title), shown.id);
      return {
        title: fileName(shown.title),
        about,
        newer: newer && { label: "Versión más reciente", go: () => show(newer) },
        older: older && { label: "Versión anterior", go: () => show(older) },
        take: win.item === undefined ? (from) => take(shown, {}, from) : undefined,
        body: win.item === undefined ? <Files items={list} shown={shown} onChoose={choose.files} onTake={take} /> : <Shown item={shown} />,
      };
    }
    const link = pictureAt(stage.session!.id, shown.id);
    const sheet = known.get(shown.id);
    if (win.nth !== undefined) {
      const { nth } = win;
      const go = (to: number) => () => turn({ program, item: shown.id, nth: to, picture: win.picture });
      const many = sheet?.many ?? 0;
      return {
        title: fileName(shown.title),
        about: many ? `${nth + 1} de ${many}` : about,
        newer: nth > 0 ? { label: "Imagen anterior", go: go(nth - 1) } : undefined,
        older: nth < many - 1 ? { label: "Siguiente imagen", go: go(nth + 1) } : undefined,
        link,
        body: <Shown item={shown} nth={nth} onKnown={learn} />,
      };
    }
    const { newer, older } = nextTo(list, shown.id);
    return {
      title: fileName(shown.title),
      about,
      newer: newer && { label: "Imagen más reciente", go: () => show(newer) },
      older: older && { label: "Imagen anterior", go: () => show(older) },
      take: win.item === undefined ? (from) => take(shown, { size: sheet?.size }, from) : undefined,
      link,
      body: win.item === undefined ? <Pictures items={list} shown={shown} onChoose={choose.pictures} onTake={take} onKnown={learn} /> : <Shown item={shown} onTake={take} onKnown={learn} />,
    };
  };

  const windows = desk.flatMap((win) => {
    const content = contentOf(win);
    return content ? [{ win, content }] : [];
  });
  const front = frontOf(windows.map((w) => w.win));
  const visible = windows.filter((w) => !w.win.minimized);
  const subWindows = windows.filter((w) => w.win.item !== undefined);

  // The arrow keys go through the pictures of the window in front.
  const keys = useRef<Content | undefined>(undefined);
  keys.current = front?.program === "pictures" ? windows.find((w) => w.win === front)?.content : undefined;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, [contenteditable]")) return;
      const to = e.key === "ArrowLeft" ? keys.current?.newer : e.key === "ArrowRight" ? keys.current?.older : undefined;
      if (!to) return;
      e.preventDefault();
      to.go();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  const button = (key: string) => (el: HTMLElement | null) => void (el ? buttons.current.set(key, el) : buttons.current.delete(key));
  const small = size !== null && size.w < SMALL;
  const ownerEs = personNameEs(name);

  const toggleProgram = (pId: ProgramId, fromEl: Element) => {
    setStartOpen(false);
    const existing = desk.find((w) => w.id === pId);
    if (!existing) return open({ program: pId }, fromEl);
    if (front?.id === pId && !existing.minimized) return move({ do: "minimize", id: pId });
    move({ do: "raise", id: pId });
  };

  return (
    <div className="computer" data-small={small} onPointerDown={(e) => startOpen && !(e.target as HTMLElement).closest(".start-menu, .start-btn") && setStartOpen(false)}>
      <div className="area" ref={setArea}>
        {/* Accesos directos de escritorio estilo Windows / Linux */}
        <div className="desktop-icons" role="group" aria-label="Accesos directos del escritorio">
          {PROGRAMS.map((p) => (
            <button
              type="button"
              key={p.id}
              className="desk-icon"
              onClick={(e) => {
                setStartOpen(false);
                desk.some((w) => w.id === p.id) ? move({ do: "raise", id: p.id }) : open({ program: p.id }, e.currentTarget);
              }}
            >
              <svg viewBox="0 0 24 24" style={{ background: `linear-gradient(145deg, ${p.light}, ${p.dark})` }} aria-hidden>
                <path d={p.mark} />
              </svg>
              <span>
                {p.name}
                {of[p.id].length > 0 && <small>({of[p.id].length})</small>}
              </span>
            </button>
          ))}
        </div>

        {!items.length && !windows.length && (
          <p className="empty">
            Todavía no hay archivos en la estación de {ownerEs}. Sus guiones, comandos y capturas aparecerán aquí cuando corra una jornada — haz clic en cualquier acceso del escritorio o en la barra de tareas abajo para abrir ventanas.
          </p>
        )}

        {/* Always in the same order: a window that is moved in the page would lose its place in a long text. */}
        {size &&
          windows
            .toSorted((a, b) => a.win.id.localeCompare(b.win.id))
            .map(({ win, content }) => <Window key={win.id} win={win} at={desk.indexOf(win)} front={win === front} desktop={size} content={content} move={move} origin={origin} buttons={buttons} />)}
      </div>

      {/* Menú Inicio estilo Windows 11 / KDE Plasma */}
      {startOpen && (
        <div className="start-menu" role="dialog" aria-label="Menú Inicio">
          <div className="start-header">
            <div>
              <b>ESTACIÓN // {ownerEs.toUpperCase()}</b>
              <small>EverLoop Workstation · x86_64</small>
            </div>
            <span className="start-badge">ONLINE</span>
          </div>
          <div className="start-grid">
            {PROGRAMS.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={(e) => {
                  setStartOpen(false);
                  desk.some((w) => w.id === p.id) ? move({ do: "raise", id: p.id }) : open({ program: p.id }, e.currentTarget);
                }}
              >
                <svg viewBox="0 0 24 24" style={{ background: `linear-gradient(145deg, ${p.light}, ${p.dark})` }} aria-hidden>
                  <path d={p.mark} />
                </svg>
                <span>
                  <b>{p.name}</b>
                  <small>{of[p.id].length ? `${of[p.id].length} elemento${of[p.id].length === 1 ? "" : "s"}` : "Listo"}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="start-footer">
            {!small && (
              <button
                type="button"
                disabled={visible.length < 2}
                onClick={() => {
                  setStartOpen(false);
                  if (size) move({ do: "arrange", boxes: sideBySide(visible.map((w) => w.win.id), size) });
                }}
              >
                Acoplar lado a lado
              </button>
            )}
            <button
              type="button"
              disabled={!windows.length}
              onClick={() => {
                setStartOpen(false);
                move({ do: visible.length ? "hide all" : "show all" });
              }}
            >
              {visible.length || !windows.length ? "Mostrar escritorio" : "Restaurar ventanas"}
            </button>
          </div>
        </div>
      )}

      {/* Barra de tareas inferior completa estilo Windows / Linux */}
      <div className="taskbar" role="group" aria-label="Barra de tareas">
        <button type="button" className="start-btn" aria-expanded={startOpen} title="Menú Inicio" onClick={() => setStartOpen((v) => !v)}>
          <svg viewBox="0 0 18 18" aria-hidden>
            <rect x="1.5" y="1.5" width="6.6" height="6.6" rx="1.2" fill="#4ca3b5" />
            <rect x="9.9" y="1.5" width="6.6" height="6.6" rx="1.2" fill="#e08a3c" />
            <rect x="1.5" y="9.9" width="6.6" height="6.6" rx="1.2" fill="#3a7d91" />
            <rect x="9.9" y="9.9" width="6.6" height="6.6" rx="1.2" fill="#4ca3b5" />
          </svg>
          {!small && <span>Inicio</span>}
        </button>

        <div className="task-sep" aria-hidden />

        <div className="task-apps">
          {PROGRAMS.map((p) => {
            const win = desk.find((w) => w.id === p.id);
            const isOpen = Boolean(win);
            const isActive = front?.id === p.id;
            return (
              <button
                type="button"
                key={p.id}
                ref={button(p.id)}
                className="task-btn"
                data-open={isOpen}
                data-active={isActive}
                title={`${p.name}${of[p.id].length ? ` (${of[p.id].length})` : ""}`}
                aria-label={p.name}
                onClick={(e) => toggleProgram(p.id, e.currentTarget)}
              >
                <svg viewBox="0 0 24 24" style={{ background: `linear-gradient(145deg, ${p.light}, ${p.dark})` }} aria-hidden>
                  <path d={p.mark} />
                </svg>
                {!small && <span className="task-label">{p.name}</span>}
                {of[p.id].length > 0 && <small className="task-count">{of[p.id].length}</small>}
              </button>
            );
          })}

          {subWindows.length > 0 && <div className="task-sep" aria-hidden />}

          {subWindows.map(({ win, content }) => {
            const isActive = front?.id === win.id;
            return (
              <button
                type="button"
                key={win.id}
                ref={button(win.id)}
                className="task-btn task-sub"
                data-open="true"
                data-active={isActive}
                title={content.title}
                aria-label={`Ventana ${content.title}`}
                onClick={() => (isActive && !win.minimized ? move({ do: "minimize", id: win.id }) : move({ do: "raise", id: win.id }))}
              >
                {win.program === "pictures" ? (
                  <span className="task-thumb">
                    <Thumb item={of.pictures.find((i) => i.id === win.item)!} nth={win.nth} />
                  </span>
                ) : (
                  <svg viewBox="0 0 24 24" style={{ background: "linear-gradient(145deg, #3a4558, #1e2531)" }} aria-hidden>
                    <path d="M7 7h10M7 12h10M7 17h6" />
                  </svg>
                )}
                {!small && <span className="task-label">{content.title}</span>}
              </button>
            );
          })}
        </div>

        <div className="tray">
          {!small && (
            <button
              type="button"
              className="tray-action"
              title="Acoplar ventanas lado a lado"
              aria-label="Acoplar ventanas lado a lado"
              disabled={visible.length < 2}
              onClick={() => size && move({ do: "arrange", boxes: sideBySide(visible.map((w) => w.win.id), size) })}
            >
              <svg viewBox="0 0 16 16" aria-hidden>
                <rect x="1.5" y="2.5" width="5.8" height="11" rx="1" />
                <rect x="8.7" y="2.5" width="5.8" height="11" rx="1" />
              </svg>
              <span>Lado a lado</span>
            </button>
          )}
          <button
            type="button"
            className="tray-action"
            title={visible.length || !windows.length ? "Minimizar todas las ventanas" : "Restaurar ventanas"}
            aria-label={visible.length || !windows.length ? "Mostrar escritorio" : "Mostrar todo"}
            disabled={!windows.length}
            onClick={() => move({ do: visible.length ? "hide all" : "show all" })}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.2" />
              <path d="M1.5 10.5h13" />
            </svg>
            {!small && <span>{visible.length || !windows.length ? "Escritorio" : "Restaurar"}</span>}
          </button>

          <div className="task-sep" aria-hidden />

          {!small && (
            <span className="tray-status" title="Red cableada Ethernet · 1 Gbps">
              <svg viewBox="0 0 16 16" aria-hidden>
                <rect x="5.5" y="1.8" width="5" height="3.4" rx="0.7" />
                <rect x="1.8" y="10.8" width="4.5" height="3.4" rx="0.7" />
                <rect x="9.7" y="10.8" width="4.5" height="3.4" rx="0.7" />
                <path d="M8 5.2v2.6M4 8h8M4 8v2.8M12 8v2.8" />
              </svg>
              <em>ESP</em>
            </span>
          )}

          <div className="tray-clock">
            <time>{clock(stage.replay?.at ?? Date.now(), state.timeZone)}</time>
            {!small && <small>{ownerEs}</small>}
          </div>

          <button
            type="button"
            className="show-desktop-sliver"
            title="Mostrar escritorio"
            aria-label="Mostrar escritorio"
            disabled={!windows.length}
            onClick={() => move({ do: visible.length ? "hide all" : "show all" })}
          />
        </div>
      </div>
    </div>
  );
}

const EMPTY: Record<ProgramId, string> = {
  pictures: "Todavía no hay imágenes. Lo que * revise aparecerá aquí.",
  files: "Todavía no hay archivos. Lo que * escriba aparecerá aquí.",
  terminal: "Todavía no hay comandos. Lo que * ejecute aparecerá aquí.",
  browser: "Todavía no hay páginas. Lo que * investigue en la web aparecerá aquí.",
};

const EDGES = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];

interface WindowProps {
  win: Win;
  /** Counted from the back. */
  at: number;
  front: boolean;
  desktop: Size;
  content: Content;
  move(m: Move): void;
  origin: RefObject<DOMRect | null>;
  buttons: RefObject<Map<string, HTMLElement>>;
}

function Window({ win, at, front, desktop, content: { title, about, newer, older, take, link, body }, move, origin, buttons }: WindowProps) {
  const { id, minimized } = win;
  const prog = programOf(win.program);
  const el = useRef<HTMLElement>(null);
  const box = boxOf(win, desktop);
  const free = desktop.w >= SMALL;

  // It flies to its taskbar button at the bottom, and back.
  const [gone, setGone] = useState(minimized);
  const was = useRef<boolean | null>(null);
  /** The button of a single picture is gone as soon as its window is back. */
  const home = useRef<DOMRect>(undefined);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = minimized;
    if (before === minimized) return;
    if (before === null) {
      if (!minimized && origin.current) fly(el.current!, origin.current, "from");
      origin.current = null;
      return;
    }
    const button = buttons.current.get(id)?.getBoundingClientRect() ?? home.current;
    home.current = button;
    if (!minimized) {
      el.current!.hidden = false;
      setGone(false);
      fly(el.current!, button, "from");
      return;
    }
    const flight = fly(el.current!, button, "to");
    if (!flight) return setGone(true);
    flight.onfinish = () => setGone(true);
    return () => flight.cancel();
  }, [minimized]);

  /** Follows the pointer until it is let go. */
  const drag = (e: PointerEvent<HTMLElement>, to: (dx: number, dy: number) => Box) => {
    if (e.button || !free) return;
    const handle = e.currentTarget;
    const [x, y] = [e.clientX, e.clientY];
    let far = false;
    const go = (now: globalThis.PointerEvent) => {
      const [dx, dy] = [now.clientX - x, now.clientY - y];
      far ||= Math.hypot(dx, dy) > 3;
      if (far) move({ do: "place", id, box: to(dx, dy) });
    };
    const stop = () => {
      handle.removeEventListener("pointermove", go);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", go);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };
  const carry = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    let from = box;
    if (win.full) {
      const own = boxOf({ ...win, full: false }, desktop);
      const { left: edge, width } = e.currentTarget.getBoundingClientRect();
      const over = e.clientX - edge;
      from = { ...own, x: over - (over / width) * own.w, y: 0 };
    }
    drag(e, (dx, dy) => inside({ ...from, x: from.x + dx, y: from.y + dy }, desktop));
  };

  return (
    <section
      ref={el}
      className="window"
      aria-label={title}
      hidden={gone}
      data-front={front}
      data-full={win.full || !free}
      data-program={win.program}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: at + 1 } as CSSProperties}
      onPointerDownCapture={() => move({ do: "raise", id })}
      onFocusCapture={() => move({ do: "raise", id })}
    >
      <header onPointerDown={carry} onDoubleClick={(e) => free && !(e.target as HTMLElement).closest("button, a") && move({ do: "fill", id })}>
        <span className="win-app-icon" style={{ background: `linear-gradient(145deg, ${prog.light}, ${prog.dark})` }} aria-hidden>
          <svg viewBox="0 0 24 24">
            <path d={prog.mark} />
          </svg>
        </span>
        <h3>
          {title} {about && <small>{about}</small>}
        </h3>
        <div className="tools">
          {(newer || older) && (
            <>
              <button type="button" aria-label={newer?.label ?? "No hay más reciente"} title={newer?.label} disabled={!newer} onClick={newer?.go}>
                <ChevronLeft size={17} strokeWidth={2} aria-hidden />
              </button>
              <button type="button" aria-label={older?.label ?? "No hay anterior"} title={older?.label} disabled={!older} onClick={older?.go}>
                <ChevronRight size={17} strokeWidth={2} aria-hidden />
              </button>
            </>
          )}
          {take && free && (
            <button type="button" aria-label="Abrir en ventana aparte" title="Abrir en ventana aparte" onClick={(e) => take(e.currentTarget)}>
              <AppWindow size={15} strokeWidth={1.9} aria-hidden />
            </button>
          )}
          {link && (
            <a href={link} target="_blank" rel="noreferrer noopener" aria-label="Abrir tamaño completo en otra pestaña" title="Abrir tamaño completo">
              <ExternalLink size={14} strokeWidth={2} aria-hidden />
            </a>
          )}
        </div>
        <div className="win-controls">
          <button type="button" aria-label="Minimizar" title="Minimizar" onClick={() => move({ do: "minimize", id })}>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="M1.5 6h9" />
            </svg>
          </button>
          {free && (
            <button type="button" aria-label={win.full ? "Restaurar tamaño" : "Maximizar"} title={win.full ? "Restaurar" : "Maximizar"} onClick={() => move({ do: "fill", id })}>
              {win.full ? (
                <svg viewBox="0 0 12 12" aria-hidden>
                  <path d="M3.5 1.8h6.7v6.7" />
                  <rect x="1.8" y="3.5" width="6.7" height="6.7" rx="0.6" />
                </svg>
              ) : (
                <svg viewBox="0 0 12 12" aria-hidden>
                  <rect x="1.8" y="1.8" width="8.4" height="8.4" rx="0.7" />
                </svg>
              )}
            </button>
          )}
          <button type="button" className="win-close" aria-label="Cerrar ventana" title="Cerrar" onClick={() => move({ do: "close", id })}>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="M2.2 2.2l7.6 7.6M9.8 2.2l-7.6 7.6" />
            </svg>
          </button>
        </div>
      </header>
      <div className="inside">{body}</div>
      {free && !win.full && EDGES.map((edge) => <i key={edge} data-edge={edge} onPointerDown={(e) => drag(e, (dx, dy) => pulled(box, edge, dx, dy))} />)}
    </section>
  );
}

/** From a button to its window, or from the window to its button. */
function fly(el: HTMLElement, button: DOMRect | undefined, way: "from" | "to"): Animation | null {
  if (!button || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const own = el.getBoundingClientRect();
  const [dx, dy] = [button.x + button.width / 2 - own.x - own.width / 2, button.y + button.height / 2 - own.y - own.height / 2];
  const there = { transform: `translate(${dx}px, ${dy}px) scale(${button.width / own.width}, ${button.height / own.height})`, opacity: 0 };
  return el.animate(way === "from" ? [there, { opacity: 1, offset: 0.4 }, {}] : [{}, { opacity: 1, offset: 0.6 }, there], { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: way === "to" ? "forwards" : "none" });
}

/** The same list as before, unless something was added or taken away. */
function useSame(items: ScreenItem[]): ScreenItem[] {
  const kept = useRef(items);
  if (kept.current.length !== items.length || kept.current[0] !== items[0]) kept.current = items;
  return kept.current;
}

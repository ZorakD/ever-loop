import { BookOpen, Check, ChevronRight, Clapperboard, Coffee, Copy, Eye, Globe, Hourglass, PenLine, Search, SquareTerminal, type LucideIcon } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Role } from "../server/types.ts";
import { portraitOf } from "../scene/portrait.ts";
import type { StyleId } from "../world/designs.ts";
import { ROLE_COLORS } from "../world/look.ts";
import { useOptionalOffice } from "./context.ts";

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const usdShort = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "menos de 1 min" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const clock = (at: string | number, timeZone: string) => new Date(at).toLocaleTimeString("es-CO", { timeZone, hour: "numeric", minute: "2-digit" });
const TOPIC_NAMES: Record<string, string> = { "oiga-esto": "Oiga esto", "zorak-d": "ZorakD" };
/** What a topic or build is called in a sentence: "fernando-website" becomes "Fernando website". */
export const nameOf = (topic: string) => TOPIC_NAMES[topic] ?? topic.charAt(0).toUpperCase() + topic.slice(1).replaceAll("-", " ");
export const day = (at: string | number, timeZone: string) => new Date(at).toLocaleDateString("es-CO", { timeZone, weekday: "short", month: "short", day: "numeric" });

const STEP_ICONS: Array<[RegExp, LucideIcon]> = [
  [/^reads\b/, BookOpen],
  [/^searches\b/, Search],
  [/^opens\b/, Globe],
  [/^waits\b/, Hourglass],
  [/^runs\b/, SquareTerminal],
];

/** What a step is about, as a picture. */
export function StepIcon({ doing, state }: { doing: string; state: string }) {
  if (state !== "working" && state !== "waiting") return null;
  const Icon = state === "waiting" ? Coffee : (STEP_ICONS.find(([is]) => is.test(doing))?.[1] ?? PenLine);
  return <Icon size={12} strokeWidth={2.2} aria-hidden />;
}

export const ROLE_ICONS: Record<Role, LucideIcon> = {
  manager: Clapperboard,
  researcher: Search,
  designer: BookOpen,
  developer: SquareTerminal,
  tester: Eye,
};

export function RoleIcon({ role, size = 13 }: { role: Role; size?: number }) {
  const Icon = ROLE_ICONS[role];
  return <Icon size={size} strokeWidth={2.2} aria-hidden />;
}

/** The person in the room, up close. */
export function Portrait({
  name,
  role,
  state,
  size = 36,
  style: propStyle,
  badge = false,
}: {
  name: string;
  role: Role;
  state?: string;
  size?: number;
  style?: StyleId;
  badge?: boolean;
}) {
  const office = useOptionalOffice();
  const style: StyleId = propStyle ?? office?.style ?? "film";
  const doing = state === "asleep" ? "sleeps" : state === "working" ? "works" : "rests";
  const show = useCallback(
    (el: HTMLCanvasElement | null) => {
      const picture = el && portraitOf(style, name, { role }, doing);
      if (picture) el.getContext("2d")!.drawImage(picture, 0, 0);
    },
    [style, name, role, doing],
  );
  return (
    <span className="portrait" data-state={state} style={{ "--role": ROLE_COLORS[role], width: size, height: size } as CSSProperties} aria-hidden>
      <canvas key={`${style} ${role} ${name} ${doing}`} width={160} height={160} ref={show} />
      {badge && (
        <i className="portrait-role-badge">
          <RoleIcon role={role} size={Math.max(10, Math.round(size * 0.3))} />
        </i>
      )}
    </span>
  );
}

export interface MenuEntry {
  label: string;
  about?: string;
  hint?: string;
  icon?: LucideIcon;
  /** The one to choose most of the time. */
  main?: boolean;
  onChoose(): void;
}

export function Menu({ entries }: { entries: Array<MenuEntry | false | null | undefined> }) {
  return (
    <ul className="menu">
      {entries
        .filter((e): e is MenuEntry => Boolean(e))
        .map(({ label, about, hint, icon: Icon, main, onChoose }) => (
          <li key={label}>
            <button type="button" data-main={main} onClick={onChoose}>
              {Icon && <Icon size={19} strokeWidth={1.6} aria-hidden />}
              <span>
                <b>{label}</b>
                {hint && <i>{hint}</i>}
                {about && <small>{about}</small>}
              </span>
              <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
            </button>
          </li>
        ))}
    </ul>
  );
}

function plainTextOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainTextOf).join("");
  if (typeof node === "object" && "props" in node) return plainTextOf((node as { props?: { children?: ReactNode } }).props?.children);
  return "";
}

function CopyablePre({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const raw = plainTextOf(children).replace(/\n$/, "");
    if (!raw) return;
    void navigator.clipboard?.writeText(raw).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };
  return (
    <div className="copy-pre">
      <button type="button" className="copy-btn" data-copied={copied} onClick={copy} title="Copiar texto al portapapeles">
        {copied ? <Check size={13} strokeWidth={2.2} aria-hidden /> : <Copy size={13} strokeWidth={1.9} aria-hidden />}
        {copied ? "¡Copiado!" : "Copiar"}
      </button>
      <pre>{children}</pre>
    </div>
  );
}

const REMARK_PLUGINS = [gfm];
const MD_COMPONENTS = {
  img: ({ alt }: { alt?: string }) => <em>Imagen: {alt || "sin descripción"}</em>,
  a: ({ href, children: text }: { href?: string; children?: ReactNode }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {text}
    </a>
  ),
  pre: ({ children: block }: { children?: ReactNode }) => <CopyablePre>{block}</CopyablePre>,
  table: ({ children: rows }: { children?: ReactNode }) => (
    <div className="prose-table-wrap">
      <table>{rows}</table>
    </div>
  ),
};

/** Texts come from agents: pictures in them are not loaded, and links open outside. */
export const Prose = memo(function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MD_COMPONENTS}>
        {children}
      </Markdown>
    </div>
  );
});

export function Sections({ sections }: { sections: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="sections">
      {sections.map(([title, text]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Loading<T> {
  value: T | null;
  error: string | null;
  again(): void;
}

/** How large something is on the page, also after it changed. */
export function useSize(el: HTMLElement | null): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setSize((before) => (before?.w === el.clientWidth && before.h === el.clientHeight ? before : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return size;
}

/** Load something for a panel. `key` says what it is: another key loads something else. */
export function useLoaded<T>(load: () => Promise<T>, key: string): Loading<T> {
  const [result, setResult] = useState<{ key: string; value: T | null; error: string | null }>({ key, value: null, error: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      (value) => current && setResult({ key, value, error: null }),
      (e: Error) => current && setResult({ key, value: null, error: e.message }),
    );
    return () => void (current = false);
  }, [key, turn]);
  const mine = result.key === key;
  return { value: mine ? result.value : null, error: mine ? result.error : null, again: () => setTurn((n) => n + 1) };
}

export function Loaded<T>({ from, children }: { from: Loading<T>; children(value: T): ReactNode }) {
  if (from.error) {
    return (
      <div className="wrong" role="alert">
        <p>{from.error}</p>
        <button type="button" onClick={from.again}>
          Reintentar
        </button>
      </div>
    );
  }
  return from.value === null ? <p className="loading">Cargando...</p> : <>{children(from.value)}</>;
}

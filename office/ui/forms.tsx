import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useOffice } from "./context.ts";
import { usd, usdShort } from "./bits.tsx";

export function Field({ label, hint, children }: { label: string; hint?: string; children(id: string, hintId: string | undefined): ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p id={`${id}-hint`}>{hint}</p>}
      {children(id, hint ? `${id}-hint` : undefined)}
    </div>
  );
}

export function TextField({ label, hint, value, onChange, long, placeholder }: { label: string; hint?: string; value: string; onChange(value: string): void; long?: number; placeholder?: string }) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) =>
        long ? (
          <textarea id={id} aria-describedby={hintId} rows={long} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input id={id} aria-describedby={hintId} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
        )
      }
    </Field>
  );
}

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: NoInfer<T>; label: string; about: string }>; onChange(value: NoInfer<T>): void }) {
  const name = useId();
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} data-checked={o.value === value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>
            <b>{o.label}</b>
            <small>{o.about}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A yes or no question. It starts on No, so that Enter alone changes nothing. */
export function Confirm({ question, yes, no = "No, volver", danger, onYes, onNo }: { question: string; yes: string; no?: string; danger?: boolean; onYes(): void; onNo(): void }) {
  const { busy } = useOffice();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="confirm" role="alertdialog" aria-label={question}>
      <p>{question}</p>
      <div className="buttons">
        <button type="button" ref={first} disabled={busy} onClick={onNo}>
          {no}
        </button>
        <button type="button" className={danger ? "danger" : "primary"} disabled={busy} onClick={onYes}>
          {busy ? "Un momento" : yes}
        </button>
      </div>
    </div>
  );
}

const AMOUNTS = [2, 5, 10, 15, 20];

export interface SpendProps {
  /** Asks for the amount. */
  label: string;
  suggested?: number;
  /** What the session may still spend already, on top of the amount. */
  already?: number;
  about?(amount: number): string;
  /** The last question, with the amount in it. */
  question(amount: number): string;
  yes: string;
  button: string;
  /** Why it cannot go on yet, such as a missing text. */
  missing?: string | null;
  /** Anything else to agree to, such as a session without publishing. */
  warning?: string | null;
  children?: ReactNode;
  onSpend(amount: number, overDaily: boolean): void;
}

/** Choose an amount, then answer a question that names it. Nothing is spent before that yes. */
export function Spend({ label, suggested, already = 0, about, question, yes, button, missing, warning, children, onSpend }: SpendProps) {
  const { state, go } = useOffice();
  const money = state.money!;
  const max = money.sessionUsd;
  const fits = Math.floor(Math.min(max, money.leftTodayUsd, money.leftMonthUsd) * 100) / 100;
  const start = Math.min(suggested ?? max, fits >= 0.5 ? fits : Math.min(5, max));
  const baseAmounts = suggested !== undefined && suggested <= 1 ? [0.5, 1, 2, 5, 10] : AMOUNTS;
  const amounts = [...new Set([...baseAmounts, start])].filter((a) => a <= max).sort((a, b) => a - b);
  const [chosen, setChosen] = useState<number | "other">(start);
  useEffect(() => {
    setChosen((prev) => (prev === "other" ? prev : start));
  }, [start]);
  const [typed, setTyped] = useState("");
  const [asking, setAsking] = useState(false);
  const other = useId();
  const own = Number(typed.trim().replace(/^\$/, "").replace(",", "."));
  const amount = chosen === "other" ? (typed.trim() && own >= 0.5 && own <= max ? Math.round(own * 100) / 100 : null) : chosen;
  const over = amount !== null && amount + already > money.leftTodayUsd + 1e-9;
  /** Unlike today's limit, the monthly limit cannot be overridden for a single session without raising it first. */
  const overMonth = amount !== null && amount + already > money.leftMonthUsd + 1e-9;
  const wrong = overMonth
    ? "Supera tu límite mensual disponible"
    : missing ?? (amount === null ? `Ingresa un monto entre $0.50 y ${usdShort(max)}` : null);

  if (asking && amount !== null) {
    const extra = [over && `Hoy podrías llegar a ${usd(money.todayUsd + amount + already)}, por encima de tu límite diario de ${usdShort(money.dailyUsd)}.`, warning].filter(Boolean).join(" ");
    return <Confirm question={`${question(amount)}${extra ? ` ${extra}` : ""}`} yes={over ? `${yes}, pasando el límite diario` : yes} onNo={() => setAsking(false)} onYes={() => onSpend(amount, over)} />;
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!wrong) setAsking(true);
      }}
    >
      {children}
      <fieldset className="amounts">
        <legend>{label}</legend>
        <p>
          Disponible hoy: <b>{usd(Math.max(0, money.leftTodayUsd))}</b> · Disponible este mes: <b>{usd(Math.max(0, money.leftMonthUsd))}</b>
        </p>
        <div>
          {amounts.map((a) => (
            <label key={a} data-checked={chosen === a}>
              <input type="radio" name={other} checked={chosen === a} onChange={() => setChosen(a)} />
              {usdShort(a)}
            </label>
          ))}
          <label data-checked={chosen === "other"}>
            <input type="radio" name={other} checked={chosen === "other"} onChange={() => setChosen("other")} />
            Otro
          </label>
          {chosen === "other" && <input aria-label="Cuántos dólares" inputMode="decimal" autoFocus value={typed} placeholder="2.50" onChange={(e) => setTyped(e.target.value)} />}
        </div>
        {amount !== null && about && <p>{about(amount)}</p>}
        {overMonth ? (
          <p className="note">
            {money.leftMonthUsd < 0.5
              ? `Tu límite mensual de ${usdShort(money.monthlyUsd)} ya se completó (${usd(money.monthUsd)} usados). Para iniciar esta jornada ahora, `
              : `Solo quedan ${usd(Math.max(0, money.leftMonthUsd))} disponibles de tu límite mensual de ${usdShort(money.monthlyUsd)} (llevas ${usd(money.monthUsd)} usados). Elige un monto menor o `}
            <button type="button" className="link" style={{ textDecoration: "underline", fontWeight: 600 }} onClick={() => go({ at: "costs" })}>
              sube el límite mensual aquí
            </button>
            .
          </p>
        ) : (
          over && (
            <p className="note">
              Eso supera tu límite diario de {usdShort(money.dailyUsd)} (llevas {usd(money.todayUsd)} hoy). Puedes autorizarlo solo para esta jornada en el siguiente paso o{" "}
              <button type="button" className="link" style={{ textDecoration: "underline", fontWeight: 600 }} onClick={() => go({ at: "costs" })}>
                ajustar el límite diario
              </button>
              .
            </p>
          )
        )}
      </fieldset>
      {/* Not disabled: a button that says why it does not go on is easier to understand. */}
      <button type="submit" className="primary wide" aria-disabled={wrong !== null}>
        {wrong ?? button}
      </button>
    </form>
  );
}

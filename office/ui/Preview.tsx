import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { Action } from "../server/actions.ts";
import type { PreviewInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { clock, day, Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";

/** A build's website on Vercel, as far as the team has published it. */
export function Preview({ name }: { name: string }) {
  const { state } = useOffice();
  const preview = useLoaded(() => readList("preview", { of: name }), name);
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { value: p, again } = preview;
  const works = sending || p?.state === "uploading" || p?.state === "building";

  useEffect(() => {
    if (sending || (p?.state !== "uploading" && p?.state !== "building")) return;
    const timer = setInterval(again, 4000);
    return () => clearInterval(timer);
  }, [sending, p?.state]);

  // Not through `act`: the rest of the office can be used meanwhile, such as to stop the team.
  const ask = async (action: Action, busy: (on: boolean) => void) => {
    busy(true);
    setProblem(null);
    try {
      await send(action);
    } catch (e) {
      setProblem((e as Error).message);
    }
    again();
    busy(false);
  };
  const make = () => ask({ action: "preview", build: name }, setSending);
  const button = (label: string, main = true) => (
    <button type="button" className={main ? "primary wide" : "wide"} disabled={works} onClick={() => void make()}>
      {label}
    </button>
  );
  const time = (at: string) => `${day(at, state.timeZone)}, ${clock(at, state.timeZone)}`;

  return (
    <Loaded from={preview}>
      {(info) =>
        !info.key ? (
          <NoKey info={info} again={again} />
        ) : (
          <div className="form preview">
            {works ? (
              <p role="status">{sending || info.state === "uploading" ? "Enviando lo último que publicó el equipo a Vercel." : "Vercel lo está compilando. Toma uno o dos minutos y el enlace aparecerá aquí."}</p>
            ) : info.url ? (
              <>
                <a className="primary wide" href={info.url} target="_blank" rel="noreferrer noopener">
                  Abrir el preview
                  <ExternalLink size={17} strokeWidth={1.9} aria-hidden />
                </a>
                <p>
                  {info.madeAt && `Del ${time(info.madeAt)}. `}
                  {info.open === null ? "" : info.open ? "Cualquiera con el enlace puede abrirlo." : "Solo tú puedes abrirlo iniciando sesión en la cuenta de Vercel de tu token."}
                </p>
                {info.open === false && (
                  <button type="button" className="wide" disabled={opening} onClick={() => void ask({ action: "open-preview", build: name }, setOpening)}>
                    {opening ? "Un momento" : "Permitir que cualquiera con el enlace lo abra"}
                  </button>
                )}
                {info.outdated && (
                  <>
                    <p>El equipo publicó algo más reciente desde entonces.</p>
                    {button("Actualizar el preview", false)}
                  </>
                )}
              </>
            ) : info.state === "failed" ? (
              <>
                <p>Vercel no pudo compilarlo: {info.problem}</p>
                {info.details && (
                  <p>
                    <a href={info.details} target="_blank" rel="noreferrer noopener">
                      Ver el log completo en Vercel
                    </a>
                  </p>
                )}
                {button("Intentar de nuevo")}
              </>
            ) : (
              <>
                <p>Vercel construye el preview con lo que el equipo lleva publicado y te da un enlace listo para compartir, sin gastar créditos.</p>
                {button("Crear preview")}
              </>
            )}
            {problem && (
              <p className="note" role="alert">
                {problem}
              </p>
            )}
          </div>
        )
      }
    </Loaded>
  );
}

/** Once, before the first preview. */
function NoKey({ info, again }: { info: PreviewInfo; again(): void }) {
  return (
    <div className="form preview">
      <p>Los previews corren en Vercel y requieren un token tuyo (solo se configura una vez).</p>
      <ol>
        <li>
          Crea un token en la{" "}
          <a href={info.keyPage} target="_blank" rel="noreferrer noopener">
            página de tokens de Vercel
          </a>
          . Una cuenta gratuita basta para proyectos personales.
        </li>
        <li>
          Guárdalo en <b>Equipo y ajustes › Llaves y tokens</b> (o en <code>.env</code> como <code>{info.keyName}=tu_token</code>).
        </li>
      </ol>
      <p>El token se queda en este PC; el equipo nunca lo recibe.</p>
      <button type="button" className="primary wide" onClick={again}>
        Listo, revisar de nuevo
      </button>
    </div>
  );
}

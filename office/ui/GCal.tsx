import { CalendarCheck2, Check, Copy, ExternalLink, FileDown, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import type { GCalInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Confirm } from "./forms.tsx";
import { RETURN_TO, SITE } from "./site.ts";
import { playClick } from "./sound.ts";

const PERSONAL_DESKTOP_KEY_URL = "https://console.cloud.google.com/auth/overview/personal?clientType=desktop";
const WEB_CLIENT_KEY_URL = "https://console.cloud.google.com/auth/clients/create";
const SIGN_IN_HREF = "/api/google?for=gcal";

export function GoogleCalendarPanel() {
  const { state, act, busy } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const gcal = useLoaded(() => readList("gcal"), "gcal");
  const [localError, setLocalError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  // Poll quietly ONLY while waiting for browser sign-in or Google Calendar API activation; stop polling once ready.
  useEffect(() => {
    if (gcal.value?.connected && gcal.value.step === "ready") return;
    const t = setInterval(() => {
      if (!document.hidden) gcal.again();
    }, 3_000);
    return () => clearInterval(t);
  }, [gcal.value?.connected, gcal.value?.step]);

  const uploadKeyFile = async (file: File | undefined) => {
    if (!file) return;
    setLocalError(null);
    try {
      const text = file.size > 40_000 ? "" : await file.text();
      await send({ action: "gcal-key", file: text });
      gcal.again();
    } catch (e) {
      setLocalError((e as Error).message);
    }
  };

  useEffect(() => {
    const drag = (e: DragEvent) => {
      e.preventDefault();
      setOver(e.type === "dragover");
      if (e.type === "drop") void uploadKeyFile(e.dataTransfer?.files[0]);
    };
    for (const k of ["dragover", "dragleave", "drop"] as const) window.addEventListener(k, drag);
    return () => {
      for (const k of ["dragover", "dragleave", "drop"] as const) window.removeEventListener(k, drag);
    };
  }, []);

  return (
    <div className="gcal-panel">
      <section className="vault-card gcal-safe-banner">
        <div className="gcal-safe-head">
          <ShieldCheck size={18} aria-hidden />
          <h3>100% separado de tus otros calendarios</h3>
        </div>
        <p>
          EverLoop crea un calendario secundario propio llamado <b>EverLoop · Contenidos</b> y <b>jamás puede leer, tocar ni modificar</b> tu calendario personal ni tus calendarios de trabajo. En tu celular o en el navegador puedes ocultarlo o mostrarlo con 1 toque.
        </p>
      </section>

      {localError && (
        <p className="note" role="alert">
          {localError}
        </p>
      )}

      <Loaded from={gcal}>
        {(info: GCalInfo) => {
          if (info.connected && info.step === "ready") {
            return (
              <div className="gcal-ready">
                <section className="studio-card gcal-status-card">
                  <div className="gcal-ready-head">
                    <span className="gcal-pill-ok">
                      <Check size={14} strokeWidth={2.5} aria-hidden />
                      Conectado
                    </span>
                    <small>Calendario independiente</small>
                  </div>
                  <h3>{info.calendarSummary ?? "EverLoop · Contenidos"}</h3>
                  <p>
                    Sincronización bidireccional activa: cada fecha de <b>Guion</b>, <b>Grabación</b>, <b>Edición</b> y <b>Publicación</b> sube al instante con recordatorios a las <b>5:00 p. m. del día anterior</b> y <b>7:00 a. m. del mismo día</b>. Si arrastras un evento a otro día en Google Calendar, también se actualiza aquí.
                  </p>
                  <p className="facts">
                    {info.syncedCount} hito{info.syncedCount === 1 ? "" : "s"} sincronizado{info.syncedCount === 1 ? "" : "s"}
                    {info.lastSyncedAt ? ` · Última sincronización: ${new Date(info.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                  </p>

                  <div className="buttons">
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => void act({ action: "gcal-sync", topic }, "stay").then(gcal.again)}
                    >
                      <RefreshCw size={14} aria-hidden />
                      {busy ? "Sincronizando..." : "Sincronizar ahora"}
                    </button>
                    {info.calendarWebUrl && (
                      <a className="gcal-ext-btn" href={info.calendarWebUrl} target="_blank" rel="noreferrer noopener">
                        Abrir Google Calendar
                        <ExternalLink size={14} aria-hidden />
                      </a>
                    )}
                  </div>
                </section>

                {confirmDisconnect ? (
                  <Confirm
                    question="¿Desconectar Google Calendar de este computador? Tu calendario 'EverLoop · Contenidos' seguirá guardado en tu cuenta de Google."
                    yes="Sí, desconectar"
                    no="Conservar"
                    danger
                    onNo={() => setConfirmDisconnect(false)}
                    onYes={() =>
                      void act({ action: "gcal-disconnect" }, "stay").then(() => {
                        setConfirmDisconnect(false);
                        gcal.again();
                      })
                    }
                  />
                ) : (
                  <button type="button" className="wide" disabled={busy} onClick={() => (playClick(), setConfirmDisconnect(true))}>
                    <Unplug size={15} aria-hidden />
                    Desconectar Google Calendar
                  </button>
                )}
              </div>
            );
          }

          const stepIdx = info.step === "key" ? 0 : info.step === "sign-in" ? 1 : 2;

          return (
            <>
              {info.problem && (
                <p className="note" role="alert">
                  {info.problem}
                </p>
              )}

              <ol className="gcal-steps">
                {/* PASO 1 */}
                <li data-state={stepIdx > 0 ? "done" : "now"}>
                  <i aria-hidden>{stepIdx > 0 ? <Check size={14} strokeWidth={2.8} /> : "1"}</i>
                  <div>
                    <h3>1. Crear tu llave gratuita en Google (1 vez)</h3>
                    {stepIdx > 0 ? (
                      <p className="facts">
                        Llave cargada ({info.project}).{" "}
                        <button
                          type="button"
                          className="link-inline"
                          onClick={() => void act({ action: "gcal-disconnect" }, "stay").then(gcal.again)}
                        >
                          Usar otra
                        </button>
                      </p>
                    ) : (
                      <div className="gcal-step-body">
                        {SITE ? (
                          <>
                            <p>Es gratis y queda guardada únicamente en este navegador. Crea un cliente OAuth web en Google Cloud y descarga el JSON:</p>
                            <a className="primary wide gcal-cta-link" href={WEB_CLIENT_KEY_URL} target="_blank" rel="noreferrer noopener">
                              Abrir Google Cloud OAuth
                              <ExternalLink size={15} aria-hidden />
                            </a>
                            <ol className="gcal-substeps">
                              <li>Si pide proyecto, elige <b>Create a new project</b> y completa el nombre de la aplicación si aparece la pantalla de consentimiento.</li>
                              <li>En tipo de aplicación elige <b>Web application (Aplicación web)</b>.</li>
                              <li>
                                En <b>Authorized redirect URIs</b> agrega exactamente:{" "}
                                <code>{RETURN_TO}</code>{" "}
                                <button
                                  type="button"
                                  className="link-inline"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(RETURN_TO);
                                    setCopiedUri(true);
                                    setTimeout(() => setCopiedUri(false), 2500);
                                  }}
                                >
                                  <Copy size={12} aria-hidden /> {copiedUri ? "Copiada ✓" : "Copiar"}
                                </button>
                              </li>
                              <li>Haz clic en <b>Create</b> y luego en <b>Download JSON</b>.</li>
                            </ol>
                          </>
                        ) : (
                          <>
                            <p>Es gratis y queda solo en tu PC. Abre el asistente rápido de Google y descarga el archivo JSON:</p>
                            <a className="primary wide gcal-cta-link" href={PERSONAL_DESKTOP_KEY_URL} target="_blank" rel="noreferrer noopener">
                              Abrir página rápida de Google
                              <ExternalLink size={15} aria-hidden />
                            </a>
                            <ol className="gcal-substeps">
                              <li>Inicia sesión con tu cuenta de Google donde usas Google Calendar.</li>
                              <li>Si pide proyecto, elige <b>Create a new project</b> (Google lo crea solo).</li>
                              <li>Verifica que esté elegido <b>Desktop app</b> (deja vacía la casilla de AI agents) y acepta.</li>
                              <li>Haz clic en <b>Download JSON</b> antes de cerrar esa ventana.</li>
                            </ol>
                          </>
                        )}
                        <label className="gcal-drop" data-over={over}>
                          <FileDown size={21} strokeWidth={1.7} aria-hidden />
                          <span>
                            <b>Arrastra aquí el archivo JSON o haz clic para elegirlo</b>
                            <small>Su nombre empieza por client_secret_...json</small>
                          </span>
                          <input
                            type="file"
                            accept=".json,application/json"
                            onChange={(e) => {
                              void uploadKeyFile(e.target.files?.[0]);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </li>

                {/* PASO 2 */}
                <li data-state={stepIdx < 1 ? "later" : stepIdx > 1 ? "done" : "now"}>
                  <i aria-hidden>{stepIdx > 1 ? <Check size={14} strokeWidth={2.8} /> : "2"}</i>
                  <div>
                    <h3>2. Autorizar calendario secundario</h3>
                    {stepIdx > 1 ? (
                      <p className="facts">Sesión autorizada</p>
                    ) : (
                      stepIdx === 1 && (
                        <div className="gcal-step-body">
                          <p>
                            Al abrir Google, marca la casilla que autoriza a EverLoop a crear y gestionar únicamente su propio calendario secundario. Si Google dice que la app no está verificada, es normal porque la acabas de crear tú mismo: dale a <b>Continuar</b>.
                          </p>
                          <a className="primary wide gcal-cta-link" href={SIGN_IN_HREF} target="_blank" rel="noreferrer noopener">
                            {info.signingIn ? "Abrir pestaña de Google otra vez" : "Iniciar sesión con Google"}
                            <ExternalLink size={15} aria-hidden />
                          </a>
                          {info.signingIn && <p className="facts">Esperando confirmación desde la pestaña de Google (avanza solo al terminar)...</p>}
                        </div>
                      )
                    )}
                  </div>
                </li>

                {/* PASO 3 */}
                <li data-state={stepIdx < 2 ? "later" : "now"}>
                  <i aria-hidden>3</i>
                  <div>
                    <h3>3. Activar Google Calendar API y crear calendario</h3>
                    {stepIdx === 2 && (
                      <div className="gcal-step-body">
                        <p>
                          Último paso de 1 clic: activa <b>Google Calendar API</b> en tu proyecto <code>{info.project}</code> dándole al botón azul <b>Enable / Habilitar</b> en Google:
                        </p>
                        {info.apiEnableUrl && (
                          <a className="primary wide gcal-cta-link" href={info.apiEnableUrl} target="_blank" rel="noreferrer noopener">
                            Habilitar Google Calendar API en Google
                            <ExternalLink size={15} aria-hidden />
                          </a>
                        )}
                        <div className="buttons">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void act({ action: "gcal-sync", topic }, "stay").then(gcal.again)}
                          >
                            <CalendarCheck2 size={15} aria-hidden />
                            {busy ? "Verificando..." : "Ya la habilité · Crear calendario y sincronizar"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              </ol>
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

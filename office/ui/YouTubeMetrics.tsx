import { ExternalLink, Eye, RefreshCw, Unplug, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Confirm } from "./forms.tsx";
import { SITE } from "./site.ts";

const YT_SIGN_IN_HREF = "/api/google?for=youtube";

export function YouTubeMetricsPanel() {
  const { state, act, busy } = useOffice();
  const topic = state.topic?.name ?? "zorak-d";
  const yt = useLoaded(() => readList("youtube"), "youtube");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showManualKey, setShowManualKey] = useState(false);
  const [rawJson, setRawJson] = useState("");

  useEffect(() => {
    if (yt.value?.connected && yt.value.step === "ready") return;
    const t = setInterval(() => {
      if (!document.hidden) yt.again();
    }, 3_000);
    return () => clearInterval(t);
  }, [yt.value?.connected, yt.value?.step]);

  const uploadKeyFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === "string" ? reader.result : "";
      if (txt.trim()) {
        void act({ action: "youtube-key", file: txt }, "stay").then((ok) => ok && yt.again());
      }
    };
    reader.readAsText(file);
  };

  return (
    <Loaded from={yt}>
      {(info) => (
        <div className="vault-view">
          <section className="studio-card">
            <h3>Métricas de YouTube en modo lectura (opcional)</h3>
            <p>
              Permite que tu equipo lea <b>vistas, likes y comentarios</b> de los videos ya publicados en tu canal de YouTube (con más de 2 días al aire) para aprender qué temas y aperturas conectan mejor.
            </p>
            <p className="note">
              <b>100% solo lectura y apagado por defecto:</b> EverLoop usa únicamente el permiso <code>youtube.readonly</code> (nunca puede subir, editar ni borrar videos de tu canal) y limpia la tabla temporal antes de 28 días.
            </p>
          </section>

          {info.problem && <p className="note">{info.problem}</p>}

          {info.step === "key" || showManualKey ? (
            <section className="studio-card">
              <h4>Paso 1 · Llave OAuth de Google Cloud</h4>
              <p>
                {SITE
                  ? 'Sube el archivo JSON de tu cliente OAuth tipo "Aplicación web" (o configura GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Vercel para conectar en 1 clic).'
                  : 'Si ya conectaste Google Calendar en este PC, EverLoop reutiliza esa misma llave automáticamente. Si aún no la tienes, sube tu archivo client_secret_*.json de tipo "Aplicación de escritorio".'}
              </p>
              <div className="buttons">
                <label className="button-like primary">
                  <Upload size={14} aria-hidden />
                  Seleccionar archivo JSON
                  <input
                    type="file"
                    accept="application/json,.json"
                    style={{ display: "none" }}
                    onChange={(e) => uploadKeyFile(e.target.files?.[0])}
                  />
                </label>
                {showManualKey && (
                  <button type="button" onClick={() => setShowManualKey(false)}>
                    Volver
                  </button>
                )}
              </div>
              <form
                className="form"
                style={{ marginTop: 12 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!rawJson.trim()) return;
                  void act({ action: "youtube-key", file: rawJson.trim() }, "stay").then((ok) => {
                    if (ok) {
                      setRawJson("");
                      setShowManualKey(false);
                      yt.again();
                    }
                  });
                }}
              >
                <textarea
                  rows={3}
                  placeholder='O pega aquí el contenido de tu archivo client_secret_*.json'
                  value={rawJson}
                  onChange={(e) => setRawJson(e.target.value)}
                />
                {rawJson.trim() && (
                  <button type="submit" className="primary" disabled={busy}>
                    Guardar llave OAuth
                  </button>
                )}
              </form>
            </section>
          ) : info.step === "sign-in" ? (
            <section className="studio-card">
              <h4>{info.oneClickAvailable ? "Conectar canal en 1 clic" : "Paso 2 · Autorizar lectura de tu canal"}</h4>
              <p>
                {info.reusingGCalKey
                  ? `Reutilizando tu proyecto de Google Cloud (${info.project ?? "Google Calendar"}). Elige tu cuenta o canal de marca de YouTube para lectura.`
                  : "Abre Google para elegir tu canal de YouTube (también funciona con canales de marca)."}
              </p>
              <div className="buttons">
                <a className="button-like primary" href={YT_SIGN_IN_HREF} target="_blank" rel="noreferrer noopener">
                  <ExternalLink size={14} aria-hidden />
                  {info.signingIn ? "Abrir autorización en navegador..." : "Conectar canal de YouTube"}
                </a>
                <button type="button" onClick={() => yt.again()}>
                  Ya autoricé · Verificar
                </button>
                <button type="button" onClick={() => setShowManualKey(true)}>
                  Cambiar llave JSON
                </button>
              </div>
            </section>
          ) : info.step === "api" ? (
            <section className="studio-card">
              <h4>Activar YouTube Data API v3 (gratis)</h4>
              <p>
                Tu cuenta ya está conectada, pero falta encender <b>YouTube Data API v3</b> una sola vez en tu proyecto de Google Cloud:
              </p>
              <div className="buttons">
                {info.apiEnableUrl && (
                  <a className="button-like primary" href={info.apiEnableUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink size={14} aria-hidden />
                    Abrir YouTube Data API v3 en Google Cloud
                  </a>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act({ action: "youtube-sync", topic }, "stay").then(() => yt.again())}
                >
                  <RefreshCw size={14} aria-hidden />
                  Ya la activé · Probar ahora
                </button>
              </div>
            </section>
          ) : (
            <>
              <section className="studio-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <h4>
                      {info.channelTitle}
                      {info.channelHandle ? ` (${info.channelHandle})` : ""}
                    </h4>
                    <small>
                      {info.lastSyncedAt
                        ? `Última lectura: ${new Date(info.lastSyncedAt).toLocaleString("es-CO")}`
                        : "Conectado en modo solo lectura"}
                    </small>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 560 }}>
                    <input
                      type="checkbox"
                      checked={info.learnFromViews}
                      disabled={busy}
                      onChange={(e) =>
                        void act({ action: "youtube-toggle-learn", topic, enabled: e.target.checked }, "stay").then(() => yt.again())
                      }
                    />
                    <span>El equipo lee las métricas antes de trabajar</span>
                  </label>
                </div>

                <div className="buttons" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act({ action: "youtube-sync", topic }, "stay").then(() => yt.again())}
                  >
                    <RefreshCw size={14} aria-hidden />
                    {busy ? "Actualizando..." : "Leer métricas ahora"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmDisconnect(true)}>
                    <Unplug size={14} aria-hidden />
                    Desconectar
                  </button>
                </div>

                {confirmDisconnect && (
                  <div style={{ marginTop: 12 }}>
                    <Confirm
                      question="¿Desconectar YouTube y borrar las tablas temporales de métricas en la memoria del equipo?"
                      yes="Sí, desconectar"
                      no="Conservar"
                      danger
                      onNo={() => setConfirmDisconnect(false)}
                      onYes={() =>
                        void act({ action: "youtube-disconnect" }, "stay").then(() => {
                          setConfirmDisconnect(false);
                          yt.again();
                        })
                      }
                    />
                  </div>
                )}
              </section>

              <section className="studio-card">
                <h4>
                  <Eye size={15} aria-hidden style={{ verticalAlign: "-2px", marginRight: 6 }} />
                  Videos recientes leídos ({info.videos.length})
                </h4>
                {!info.videos.length ? (
                  <p className="note">Aún no aparecen videos públicos en este canal.</p>
                ) : (
                  <table className="amounts-table">
                    <thead>
                      <tr>
                        <th>Video</th>
                        <td>Vistas · Likes · Comentarios</td>
                      </tr>
                    </thead>
                    <tbody>
                      {info.videos.slice(0, 12).map((v) => (
                        <tr key={v.id}>
                          <th scope="row">
                            {v.title}
                            <small>{v.publishedAt.slice(0, 10)}</small>
                          </th>
                          <td>
                            <b>{v.views ?? "—"} vistas</b>
                            <small>
                              {v.likes ?? "—"} likes · {v.comments ?? "—"} comentarios
                            </small>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </Loaded>
  );
}

import { Check, Edit3, Eye, HelpCircle, Sparkles, UserRound } from "lucide-react";
import { useState } from "react";
import { readList } from "./api.ts";
import { Loaded, nameOf, Prose, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { MicButton } from "./Mic.tsx";
import { playClick } from "./sound.ts";

const BIBLE_VOICE_PROMPTS = [
  "¿Qué haces en tu día a día, qué deportes/hobbies practicas (ej. pádel, juegos) o con quién compartes tiempo?",
  "¿Alguna anécdota, lugar habitual, costumbre o situación real que algún día pueda conectar con una historia?",
  "¿Alguna expresión propia, opinión o forma tuya de ver las cosas que quieras que el equipo tenga presente?",
];

export function CreatorBiblePanel() {
  const { state, act, busy } = useOffice();
  const topic = state.topic?.name ?? "oiga-esto";
  const bible = useLoaded(() => readList("creatorBible", { topic }), `creator-bible ${topic}`);
  const [voiceNote, setVoiceNote] = useState("");
  const [editingFull, setEditingFull] = useState(false);
  const [draftText, setDraftText] = useState("");

  const addQuickMemory = async () => {
    const clean = voiceNote.trim();
    if (clean.length < 2) return;
    if (await act({ action: "append-creator-bible", topic, note: clean }, "stay")) {
      setVoiceNote("");
      bible.again();
    }
  };

  const saveFullEdit = async () => {
    if (draftText.trim().length < 10) return;
    if (await act({ action: "save-creator-bible", topic, text: draftText }, "stay")) {
      setEditingFull(false);
      bible.again();
    }
  };

  return (
    <div className="studio">
      <Loaded from={bible}>
        {(data) => (
          <>
            <section className="studio-card context-brief-card">
              <div className="context-head">
                <div>
                  <b>
                    <Sparkles size={15} aria-hidden /> Alimentar mi Biblia por voz o texto (Gratis · $0)
                  </b>
                  <small>
                    Privada al 100% (nunca sale al fork público) y compartida entre{" "}
                    {data.syncedChannels.map(nameOf).join(" y ")}. Además, el Showrunner la retroalimenta automáticamente cuando detecta datos nuevos en tus notas de voz.
                  </small>
                </div>
                <MicButton
                  label="Hablar para mi Biblia"
                  onText={(spoken) => setVoiceNote((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
                />
              </div>

              <div className="context-guide">
                <span>
                  <HelpCircle size={13} aria-hidden />
                  ¿Qué vale oro guardar aquí para cuando busques ejemplos en futuros videos?
                </span>
                <ul>
                  {BIBLE_VOICE_PROMPTS.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>

              <textarea
                rows={3}
                placeholder="Habla tranquilo sin preocuparte por errores del micrófono: el equipo interpreta la transcripción fonética..."
                value={voiceNote}
                onChange={(e) => setVoiceNote(e.target.value)}
              />

              <div className="buttons">
                <button
                  type="button"
                  className="primary"
                  disabled={busy || voiceNote.trim().length < 2}
                  onClick={() => void addQuickMemory()}
                >
                  <Check size={14} aria-hidden />
                  Agregar a mi Biblia viva
                </button>
              </div>
            </section>

            <section className="studio-card">
              <div className="studio-bar" style={{ marginBottom: 10 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 650, fontSize: 14 }}>
                  <UserRound size={16} aria-hidden />
                  Perfil vivo actual (`/creator/perfil.md`)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playClick();
                    if (!editingFull) setDraftText(data.text);
                    setEditingFull((v) => !v);
                  }}
                >
                  {editingFull ? (
                    <>
                      <Eye size={14} aria-hidden /> Ver lectura
                    </>
                  ) : (
                    <>
                      <Edit3 size={14} aria-hidden /> Editar documento completo
                    </>
                  )}
                </button>
              </div>

              {editingFull ? (
                <div className="form">
                  <textarea
                    rows={18}
                    style={{ width: "100%", fontFamily: "inherit", fontSize: 13.5, lineHeight: 1.5, padding: 12, borderRadius: 12 }}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                  />
                  <div className="buttons">
                    <button type="button" onClick={() => setEditingFull(false)}>
                      Cancelar
                    </button>
                    <button type="button" className="primary" disabled={busy || draftText.trim().length < 10} onClick={() => void saveFullEdit()}>
                      Guardar cambios en mi Biblia
                    </button>
                  </div>
                </div>
              ) : (
                <div className="msg-body-card">
                  <Prose>{data.text}</Prose>
                </div>
              )}
            </section>
          </>
        )}
      </Loaded>
    </div>
  );
}

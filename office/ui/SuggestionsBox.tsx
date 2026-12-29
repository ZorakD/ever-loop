import { Flame, Lightbulb, Link2, Plus, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { useState, type CSSProperties } from "react";
import type { StudioSuggestion } from "../server/types.ts";
import { ROLE_COLORS } from "../world/look.ts";
import { RoleIcon } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { roleNameEs } from "./es.ts";
import { MicButton } from "./Mic.tsx";
import { playClick } from "./sound.ts";

export interface SuggestionsBoxProps {
  topic: string;
  suggestions: StudioSuggestion[];
  variant?: "corkboard" | "panel";
  onChanged(): void;
}

const CHANNELS = [
  { id: "oiga-esto", label: "Oiga esto" },
  { id: "zorak-d", label: "ZorakD" },
] as const;

export function SuggestionsBox({ topic, suggestions, variant = "corkboard", onChanged }: SuggestionsBoxProps) {
  const { act, busy } = useOffice();
  const [focusHint, setFocusHint] = useState("");
  const [channelTarget, setChannelTarget] = useState<string>("all");
  const [generating, setGenerating] = useState(false);
  const [channelOverrides, setChannelOverrides] = useState<Record<string, string[]>>({});

  const askMoreIdeas = async () => {
    setGenerating(true);
    try {
      const ok = await act(
        {
          action: "generate-suggestions",
          topic,
          focus: focusHint.trim() || undefined,
          channel: channelTarget,
          count: 4,
        },
        "stay",
      );
      if (ok) {
        setFocusHint("");
        onChanged();
      }
    } finally {
      setGenerating(false);
    }
  };

  const channelsOf = (s: StudioSuggestion): string[] => channelOverrides[s.id] ?? s.channels ?? [];

  const toggleCardChannel = (s: StudioSuggestion, chId: string) => {
    playClick();
    const cur = channelsOf(s);
    const next = cur.includes(chId) ? cur.filter((c) => c !== chId) : [...cur, chId];
    setChannelOverrides((prev) => ({ ...prev, [s.id]: next }));
  };

  const acceptOne = async (s: StudioSuggestion, toPipeline: boolean) => {
    if (
      await act(
        {
          action: "accept-suggestion",
          topic,
          id: s.id,
          toPipeline,
          channels: channelsOf(s),
        },
        "stay",
      )
    ) {
      onChanged();
    }
  };

  const dismissOne = async (id: string) => {
    if (await act({ action: "dismiss-suggestion", topic, id }, "stay")) {
      onChanged();
    }
  };

  const clearAll = async () => {
    if (await act({ action: "dismiss-suggestion", topic, clearAll: true }, "stay")) {
      onChanged();
    }
  };

  return (
    <section className="suggestions-box" data-variant={variant} aria-label="Casilla separada de sugerencias de ideas">
      <div className="suggestions-banner">
        <div className="suggestions-intro">
          <div className="suggestions-agents" aria-hidden>
            <span className="sug-agent-pill" style={{ "--role": ROLE_COLORS.researcher } as CSSProperties}>
              <RoleIcon role="researcher" size={12} />
              Investigador
            </span>
            <span className="sug-agent-pill" style={{ "--role": ROLE_COLORS.manager } as CSSProperties}>
              <RoleIcon role="manager" size={12} />
              Showrunner
            </span>
          </div>
          <p>
            Sugerencias creadas cruzando <b>tu Biblia personal</b> con los <b>temas e ideas que ya tienes en tu banco</b>. Viven en esta casilla aparte para no interrumpirte: ninguna entra a tus semillas hasta que tú la elijas.
          </p>
        </div>

        <form
          className="suggestions-controls"
          onSubmit={(e) => {
            e.preventDefault();
            void askMoreIdeas();
          }}
        >
          <input
            type="text"
            value={focusHint}
            onChange={(e) => setFocusHint(e.target.value)}
            placeholder="Rumbo opcional (ej: conversaciones cotidianas, psicología, pádel, viajes... o déjalo vacío)"
            aria-label="Rumbo opcional para las sugerencias"
          />
          <MicButton
            compact
            label="Dictar rumbo opcional"
            onText={(spoken) => setFocusHint((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))}
          />
          <select
            value={channelTarget}
            onChange={(e) => setChannelTarget(e.target.value)}
            aria-label="Canal objetivo para las sugerencias"
          >
            <option value="all">Oiga esto + ZorakD</option>
            <option value="oiga-esto">Solo Oiga esto</option>
            <option value="zorak-d">Solo ZorakD</option>
          </select>
          <button type="submit" className="sug-generate-btn" disabled={busy || generating}>
            {generating ? <RefreshCw size={14} className="spin-icon" aria-hidden /> : <Sparkles size={14} aria-hidden />}
            {generating
              ? "Cruzando tu Biblia y tus temas..."
              : suggestions.length > 0
                ? "Sugerir 4 ideas más"
                : "Sugerir 4 ideas nuevas"}
          </button>
          {suggestions.length > 1 && (
            <button
              type="button"
              className="sug-clear-btn"
              disabled={busy || generating}
              onClick={() => void clearAll()}
              title="Despejar todas las sugerencias actuales (no volverán a repetirse)"
            >
              <Trash2 size={13} aria-hidden />
              Limpiar
            </button>
          )}
        </form>
      </div>

      {suggestions.length === 0 ? (
        <div className="suggestions-empty">
          <Lightbulb size={24} aria-hidden />
          <b>Tu casilla de sugerencias está tranquila</b>
          <p>
            Cuando tengas ganas de explorar ideas nuevas inspiradas en tus conversaciones, tus hobbies y los temas que ya has ido trabajando, dale a <b>«Sugerir 4 ideas nuevas»</b> arriba (~$0.01). Puedes pedir lotes nuevos cuantas veces quieras sin que repita las anteriores.
          </p>
        </div>
      ) : (
        <div className="suggestions-grid">
          {suggestions.map((s) => {
            const chs = channelsOf(s);
            const roleColor = ROLE_COLORS[s.agentRole] ?? ROLE_COLORS.researcher;
            return (
              <article key={s.id} className="suggestion-card" style={{ "--role": roleColor } as CSSProperties}>
                <header className="suggestion-card-top">
                  <span className="sug-agent-pill" style={{ "--role": roleColor } as CSSProperties}>
                    <RoleIcon role={s.agentRole} size={11} />
                    {roleNameEs(s.agentRole)}
                  </span>
                  <span className="sug-group-tag">{s.group}</span>
                  <div className="sug-channel-toggles" role="group" aria-label="Canales sugeridos">
                    {CHANNELS.map((ch) => {
                      const active = chs.includes(ch.id);
                      return (
                        <button
                          type="button"
                          key={ch.id}
                          data-ch={ch.id}
                          data-on={active}
                          onClick={() => toggleCardChannel(s, ch.id)}
                          title="Clic para ajustar a qué canal iría si la guardas"
                        >
                          {ch.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="sug-dismiss-x"
                    disabled={busy}
                    onClick={() => void dismissOne(s.id)}
                    title="Descartar esta sugerencia (no volverá a repetirse)"
                    aria-label="Descartar sugerencia"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </header>

                <h4 className="suggestion-title">{s.title}</h4>
                <p className="suggestion-spark">💡 {s.spark}</p>

                {s.inspiredBy && (
                  <p className="suggestion-origin">
                    <Link2 size={12} aria-hidden />
                    <span>{s.inspiredBy}</span>
                  </p>
                )}

                <footer className="suggestion-actions">
                  <button
                    type="button"
                    className="save-seed"
                    disabled={busy}
                    onClick={() => void acceptOne(s, false)}
                  >
                    <Plus size={14} aria-hidden />
                    Guardar en Semillas
                  </button>
                  <button
                    type="button"
                    className="save-focus"
                    disabled={busy}
                    onClick={() => void acceptOne(s, true)}
                  >
                    <Flame size={14} aria-hidden />
                    Pasar a En foco
                  </button>
                  <button
                    type="button"
                    className="discard-lite"
                    disabled={busy}
                    onClick={() => void dismissOne(s.id)}
                  >
                    Descartar
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

import { Check, Download, ImagePlus, KeyRound, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { SketchAspect, StudioItem } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { MicButton } from "./Mic.tsx";
import { playClick } from "./sound.ts";

function inferAspect(item: StudioItem, topic: string): SketchAspect {
  if (item.sketchAspect) return item.sketchAspect;
  const ch = item.channels ?? [];
  if (ch.includes("zorak-d") && !ch.includes("oiga-esto")) return "16:9";
  if (ch.length === 0 && topic === "zorak-d") return "16:9";
  return "9:16";
}

function buildDefaultPromptUi(item: StudioItem, aspect: SketchAspect): string {
  const cleanNote = (item.note ?? "")
    .replace(/^capturada desde el celular$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  const framing =
    aspect === "16:9"
      ? "Composición horizontal 16:9 para thumbnail de YouTube: sujeto u objeto protagonista nítido con alto contraste, iluminación cinematográfica natural y espacio limpio lateral para texto."
      : "Composición vertical 9:16 para portada de Reel / TikTok: encuadre central expresivo, iluminación cálida editorial y zonas superior e inferior despejadas.";
  return [
    `Boceto fotográfico editorial realista sobre: "${item.title}".`,
    cleanNote ? `Contexto visual: ${cleanNote}.` : "",
    framing,
    "Sin letras, sin palabras escritas, sin marcas de agua ni logotipos dentro de la imagen.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function CoverSketchBox({
  topic,
  item,
  onChanged,
  onOpenKeys,
}: {
  topic: string;
  item: StudioItem;
  onChanged(): void;
  onOpenKeys(): void;
}) {
  const { act, busy } = useOffice();
  const [open, setOpen] = useState(() => Boolean(item.sketchAt));
  const [aspect, setAspect] = useState<SketchAspect>(() => inferAspect(item, topic));
  const [prompt, setPrompt] = useState<string>(() => item.sketchPrompt || buildDefaultPromptUi(item, inferAspect(item, topic)));
  const [customEdited, setCustomEdited] = useState(() => Boolean(item.sketchPrompt));

  useEffect(() => {
    const nextAspect = inferAspect(item, topic);
    setAspect(nextAspect);
    setPrompt(item.sketchPrompt || buildDefaultPromptUi(item, nextAspect));
    setCustomEdited(Boolean(item.sketchPrompt));
  }, [item.id]);

  const sketch = useLoaded(
    () => (open ? readList("sketch", { id: item.id }) : Promise.resolve({ exists: Boolean(item.sketchAt), dataUrl: null, hasKey: true })),
    `sketch:${item.id}:${open}:${item.sketchAt ?? 0}`,
  );

  const changeAspect = (next: SketchAspect) => {
    playClick();
    setAspect(next);
    if (!customEdited) {
      setPrompt(buildDefaultPromptUi(item, next));
    }
  };

  const resetPrompt = () => {
    playClick();
    setCustomEdited(false);
    setPrompt(buildDefaultPromptUi(item, aspect));
  };

  const generate = async () => {
    const ok = await act(
      {
        action: "generate-sketch",
        topic,
        id: item.id,
        aspect,
        prompt: prompt.trim() || undefined,
      },
      "stay",
    );
    if (ok) {
      sketch.again();
      onChanged();
    }
  };

  return (
    <details
      className="sketch-box"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span className="sketch-summary-title">
          <ImagePlus size={14} aria-hidden />
          <b>Boceto visual IA de portada</b>
          <small>Google AI Studio · ~$0.03</small>
        </span>
        {item.sketchAt && (
          <em className="sketch-ready-pill">
            <Check size={12} aria-hidden />
            {item.sketchAspect ?? aspect}
          </em>
        )}
      </summary>

      {open && (
        <div className="sketch-body">
          <Loaded from={sketch}>
            {(view) => (
              <>
                {!view.hasKey ? (
                  <div className="sketch-missing-key">
                    <p>
                      Conecta tu llave opcional de <b>Google AI Studio</b> (<code>GEMINI_API_KEY</code>) para generar bocetos visuales de portada o thumbnail (~$0.03 por imagen 1K).
                    </p>
                    <button type="button" onClick={onOpenKeys}>
                      <KeyRound size={14} aria-hidden />
                      Configurar GEMINI_API_KEY
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="sketch-aspect-bar" role="group" aria-label="Formato del boceto">
                      <button
                        type="button"
                        aria-pressed={aspect === "9:16"}
                        disabled={busy}
                        onClick={() => changeAspect("9:16")}
                      >
                        9:16 Vertical (Oiga esto)
                      </button>
                      <button
                        type="button"
                        aria-pressed={aspect === "16:9"}
                        disabled={busy}
                        onClick={() => changeAspect("16:9")}
                      >
                        16:9 Horizontal (ZorakD)
                      </button>
                    </div>

                    <div className="context-free-top">
                      <span>Descripción visual para la imagen (sin letras)</span>
                      <div className="sketch-prompt-tools">
                        {customEdited && (
                          <button type="button" className="plain" title="Volver al prompt sugerido" onClick={resetPrompt}>
                            <RotateCcw size={13} aria-hidden />
                            Sugerido
                          </button>
                        )}
                        <MicButton
                          compact
                          label="Dictar visual"
                          onText={(spoken) => {
                            setCustomEdited(true);
                            setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
                          }}
                        />
                      </div>
                    </div>

                    <textarea
                      rows={3}
                      value={prompt}
                      onChange={(e) => {
                        setCustomEdited(true);
                        setPrompt(e.target.value);
                      }}
                      placeholder="Describe la escena visual que quieres ver como referencia de portada..."
                    />

                    <div className="sketch-actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || !prompt.trim()}
                        onClick={() => void generate()}
                      >
                        <Sparkles size={14} aria-hidden />
                        {busy ? "Generando imagen..." : view.dataUrl ? "Regenerar boceto (~$0.03)" : "Generar boceto IA (~$0.03)"}
                      </button>
                      {view.dataUrl && (
                        <a
                          className="sketch-download-btn"
                          href={view.dataUrl}
                          download={`${item.id}-${aspect === "16:9" ? "thumbnail" : "portada"}.jpg`}
                        >
                          <Download size={14} aria-hidden />
                          Descargar JPG
                        </a>
                      )}
                    </div>
                  </>
                )}

                {view.dataUrl && (
                  <div className="sketch-preview-wrap" data-aspect={item.sketchAspect ?? aspect}>
                    <img
                      src={view.dataUrl}
                      alt={`Boceto visual para ${item.title}`}
                      className="sketch-preview"
                    />
                  </div>
                )}
              </>
            )}
          </Loaded>
        </div>
      )}
    </details>
  );
}

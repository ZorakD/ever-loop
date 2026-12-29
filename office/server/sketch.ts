import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadEnvFile } from "../../src/cli/commands.ts";
import type { Paths } from "../../src/paths.ts";
import { readStudio, saveStudio } from "./content.ts";
import type { Office } from "./office.ts";
import type { SketchAspect, SketchView, StudioItem } from "./types.ts";

/**
 * Optional AI visual cover / thumbnail sketch generator powered by Google AI Studio
 * (`GEMINI_API_KEY` + `gemini-nano-banana-3` via Interactions API, ~$0.03 per 1K JPEG).
 *
 * Sketches are stored as binary JPEGs under `topics/sketches/<ideaId>.jpg` (git-ignored
 * in the public fork and backed up privately to `ZorakD/ever-loop-results` by `vault.ts`).
 */

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const SKETCH_MODEL = "gemini-nano-banana-3";
export const SKETCH_IMAGE_SIZE = "1K";
export const SKETCH_USD = 0.0336;
export const SKETCH_ASPECTS = ["9:16", "16:9"] as const satisfies readonly SketchAspect[];

export function hasGeminiKey(paths?: Paths): boolean {
  if (!process.env.GEMINI_API_KEY?.trim() && paths) loadEnvFile(paths.root);
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function requireGeminiKey(override?: string, paths?: Paths): string {
  if (!override && !process.env.GEMINI_API_KEY?.trim() && paths) loadEnvFile(paths.root);
  const key = (override ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!key) {
    throw new Error("Configura primero tu GEMINI_API_KEY en Equipo y ajustes › Llaves y tokens.");
  }
  return key;
}

function sketchFile(paths: Paths, ideaId: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/i.test(ideaId)) {
    throw new Error("identificador de pieza inválido");
  }
  return join(paths.topics, "sketches", `${ideaId}.jpg`);
}

function writeAtomicBytes(file: string, data: Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

async function describeGoogleProblem(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  const msg = String(body?.error?.message ?? "").trim().slice(0, 260);
  if (res.status === 400 && /api key/i.test(msg)) {
    return new Error("Google AI Studio rechazó esta llave. Revisa que esté bien copiada y activa.");
  }
  if (res.status === 401 || res.status === 403) {
    return new Error("Google AI Studio no aceptó esta llave (401/403). Verifica tu GEMINI_API_KEY en Google AI Studio.");
  }
  if (res.status === 402) {
    return new Error("Tu cuenta de Google AI Studio alcanzó su límite de saldo o facturación.");
  }
  if (res.status === 429) {
    return new Error("Google AI Studio alcanzó el límite temporal de solicitudes (429). Intenta de nuevo en un minuto.");
  }
  if (res.status >= 500) {
    return new Error("Google AI Studio no responde en este momento. Intenta de nuevo en unos segundos.");
  }
  return new Error(`Google AI Studio rechazó la solicitud (${msg || `HTTP ${res.status}`}).`);
}

/** Verifies whether Google AI Studio accepts the configured key. Free ($0): reads `/v1beta/models`. */
export async function checkGeminiKey(override?: string, fetcher: typeof fetch = fetch, paths?: Paths): Promise<void> {
  const key = requireGeminiKey(override, paths);
  let res: Response;
  try {
    res = await fetcher(`${GEMINI_API_BASE}/models`, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("No se pudo conectar con Google AI Studio. Revisa tu conexión a internet.");
  }
  if (!res.ok) throw await describeGoogleProblem(res);
  await res.body?.cancel().catch(() => {});
}

export function defaultSketchPrompt(item: Pick<StudioItem, "title" | "note" | "group">, aspect: SketchAspect): string {
  const cleanNote = (item.note ?? "")
    .replace(/^capturada desde el celular$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
  const framing =
    aspect === "16:9"
      ? "Composición horizontal 16:9 para thumbnail de YouTube: un solo sujeto u objeto protagonista nítido con alto contraste, iluminación cinematográfica natural y espacio limpio a un lado para colocar texto después."
      : "Composición vertical 9:16 para portada de Reel / TikTok: encuadre central expresivo, iluminación cálida editorial con profundidad de campo y zona superior/inferior despejada.";
  return [
    `Boceto fotográfico editorial realista sobre: "${item.title}".`,
    cleanNote ? `Contexto visual: ${cleanNote}.` : "",
    framing,
    "Sin letras, sin palabras escritas, sin marcas de agua ni logotipos dentro de la imagen.",
  ]
    .filter(Boolean)
    .join(" ");
}

function extractImageBuffer(said: unknown): Buffer | null {
  if (!said || typeof said !== "object") return null;
  const obj = said as {
    steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: unknown }> }>;
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: unknown } }> } }>;
  };
  if (Array.isArray(obj.steps)) {
    const parts = obj.steps
      .filter((s) => s?.type === "model_output")
      .flatMap((s) => (Array.isArray(s.content) ? s.content : []));
    const found = parts.find((c) => c?.type === "image" && typeof c.data === "string");
    if (found && typeof found.data === "string" && found.data.length > 0) {
      return Buffer.from(found.data, "base64");
    }
  }
  if (Array.isArray(obj.candidates)) {
    for (const cand of obj.candidates) {
      for (const part of cand?.content?.parts ?? []) {
        const b64 = part?.inlineData?.data;
        if (typeof b64 === "string" && b64.length > 0) return Buffer.from(b64, "base64");
      }
    }
  }
  return null;
}

export function readCoverSketch(paths: Paths, ideaId: string): SketchView {
  const file = sketchFile(paths, ideaId);
  const hasKey = hasGeminiKey(paths);
  if (!existsSync(file)) return { exists: false, dataUrl: null, hasKey };
  const bytes = readFileSync(file);
  return {
    exists: true,
    dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`,
    hasKey,
  };
}

export async function generateCoverSketch(
  o: Office,
  opts: { topic: string; ideaId: string; aspect: SketchAspect; prompt?: string },
  fetcher: typeof fetch = fetch,
): Promise<{ prompt: string; aspect: SketchAspect; bytes: number }> {
  const key = requireGeminiKey(undefined, o.paths);
  const board = readStudio(o.paths, opts.topic);
  const idx = board.items.findIndex((i) => i.id === opts.ideaId);
  if (idx < 0) throw new Error("esa idea ya no está en el tablero");
  const item = board.items[idx]!;
  const finalPrompt = (opts.prompt ?? "").trim() || defaultSketchPrompt(item, opts.aspect);

  let res: Response;
  try {
    res = await fetcher(`${GEMINI_API_BASE}/interactions`, {
      method: "POST",
      headers: {
        "x-goog-api-key": key,
        "Content-Type": "application/json",
        "Api-Revision": "2026-05-20",
      },
      body: JSON.stringify({
        model: SKETCH_MODEL,
        input: [{ type: "text", text: finalPrompt }],
        response_format: {
          type: "image",
          mime_type: "image/jpeg",
          aspect_ratio: opts.aspect,
          image_size: SKETCH_IMAGE_SIZE,
        },
      }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new Error("No se pudo completar la generación con Google AI Studio. Revisa tu conexión e inténtalo de nuevo.");
  }

  if (!res.ok) throw await describeGoogleProblem(res);
  const payload = await res.json().catch(() => null);
  const picture = extractImageBuffer(payload);
  if (!picture || picture.length === 0) {
    throw new Error("Google AI Studio respondió sin imagen para ese prompt. Ajusta la descripción e inténtalo de nuevo.");
  }

  writeAtomicBytes(sketchFile(o.paths, item.id), picture);
  board.items[idx] = {
    ...item,
    sketchAt: Date.now(),
    sketchAspect: opts.aspect,
    sketchPrompt: finalPrompt,
    updatedAt: new Date().toISOString().slice(0, 10),
  };
  await saveStudio(o, opts.topic, board, { skipGCal: true });
  return { prompt: finalPrompt, aspect: opts.aspect, bytes: picture.length };
}

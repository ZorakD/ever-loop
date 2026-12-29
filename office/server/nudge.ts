import { loadProject } from "../../src/config/load.ts";
import type { Office } from "./office.ts";
import { autoCategorize, needsIdeaNudge, pushMobileAgenda, readCreatorBible, readStudio, saveStudio } from "./content.ts";
import type { StudioItem, StudioSuggestion } from "./types.ts";

const NUDGE_MODEL = "claude-haiku-5-5";
const DEFAULT_SUGGEST_MODEL = "claude-sonnet-5-6";
const BATCH_CONCURRENCY = 5;
const activeNudgeRuns = new Map<string, Promise<number>>();

export const isBlankSeed = needsIdeaNudge;

interface NudgePayload {
  spark: string;
  question: string;
  channels: string[];
  group: string;
}

function parseNudgeJson(raw: string, validChannels: readonly string[]): NudgePayload | null {
  try {
    const cleaned = raw.trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const spark = typeof obj.spark === "string" ? obj.spark.replace(/\s+/g, " ").trim().slice(0, 260) : "";
    const question = typeof obj.question === "string" ? obj.question.replace(/\s+/g, " ").trim().slice(0, 220) : "";
    if (!spark && !question) return null;
    const allowed = new Set(validChannels);
    const channels = Array.isArray(obj.channels)
      ? obj.channels.filter((c): c is string => typeof c === "string").map((c) => c.trim().toLowerCase()).filter((c) => allowed.has(c))
      : [];
    const group = typeof obj.group === "string" ? obj.group.trim().slice(0, 80) : "";
    return { spark, question, channels, group };
  } catch {
    return null;
  }
}

async function generateSeedNudge(o: Office, topic: string, item: StudioItem, validChannels: readonly string[]): Promise<NudgePayload | null> {
  const money = o.money();
  if (money && (money.leftTodayUsd < 0.01 || money.leftMonthUsd < 0.01)) {
    throw new Error("alcanzaste tu límite de presupuesto disponible hoy para generar el empujón automático");
  }

  let bibleDigest = "";
  try {
    const bible = await readCreatorBible(o, topic);
    bibleDigest = bible.text.slice(0, 1600);
  } catch {
    bibleDigest = "";
  }

  const rawExisting = /^capturada desde el celular$/i.test(item.note.trim()) ? "" : item.note.trim();

  const prompt = [
    `Eres el Showrunner editorial del creador. La idea de abajo suele venir de dictado por voz (STT en español colombiano + spanglish), así que interpreta con oído fonético cualquier palabra mal transcrita sin tomar errores de micrófono literalmente.`,
    `Tu tarea es darle un "empujón" inicial MUY CORTO (máximo 2 líneas breves, sin muros de texto ni diminutivos) para que deje de ser una semilla fría y le dé ganas de desarrollarla:`,
    `1. "spark": 1 sola frase corta y atractiva (~18-28 palabras) proponiendo el enfoque (conectando una situación cotidiana concreta con la idea o fenómeno de fondo).`,
    `2. "question": 1 sola pregunta corta y directa (~12-20 palabras) para que él responda por voz qué quiere contar (si encaja natural con algún hobby o contexto real de su Biblia personal de abajo, conéctalo sin inventarle recuerdos falsos).`,
    `3. "channels": array con los canales sugeridos entre ${JSON.stringify(validChannels)} (ej. ["oiga-esto"] para vertical ágil 45-90s, ["zorak-d"] para ensayo/crónica larga en YouTube, o ambos).`,
    `4. "group": una categoría de ["Tecnología", "Psicología y curiosidades", "Viajes y crónicas", "Ciudad y vida urbana", "Stand-up / Cotidiano", "Gaming y cultura pop", "Ficción y narrativa"].`,
    bibleDigest ? `\nResumen de la Biblia Personal del creador (solo contexto real):\n${bibleDigest}` : "",
    `\nSemilla: "${item.title}"${rawExisting ? `\nNota actual: "${rawExisting}"` : ""}`,
    `\nResponde ÚNICAMENTE un JSON válido sin texto extra: {"spark":"...","question":"...","channels":["..."],"group":"..."}`,
  ].join("\n");

  const res = await o.client.messages.create({
    model: NUDGE_MODEL,
    max_tokens: 260,
    messages: [{ role: "user", content: prompt }],
  });

  let rawText = "";
  for (const b of res.content) {
    if (b.type === "text") {
      rawText = b.text;
      break;
    }
  }
  if (!rawText) return null;
  return parseNudgeJson(rawText, validChannels);
}

function applyPayloadToItem(prev: StudioItem, payload: NudgePayload, shared: boolean): StudioItem {
  const cleanPrev = /^capturada desde el celular$/i.test(prev.note.trim()) ? "" : prev.note.trim();
  const sparkLines = [
    payload.spark ? `💡 ${payload.spark}` : "",
    payload.question ? `❓ ${payload.question}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const nextNote = cleanPrev ? `${cleanPrev}\n\n${sparkLines}`.slice(0, 2000) : sparkLines;
  const keepChannels = prev.channels && prev.channels.length > 0;
  const keepGroup = prev.group && prev.group !== "Por clasificar";

  return {
    ...prev,
    note: nextNote,
    nudged: true,
    group: keepGroup ? prev.group : autoCategorize(prev.title, nextNote, payload.group),
    ...(shared && !keepChannels && payload.channels.length ? { channels: payload.channels } : {}),
    ...(payload.question && (!prev.questions || prev.questions.length === 0) ? { questions: [payload.question] } : {}),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

/** Genera en ~1.5s (~$0.0003 con Haiku 5.5) un empujón corto de 2 líneas para una semilla específica. */
export async function nudgeSingleIdea(o: Office, topic: string, ideaId: string): Promise<boolean> {
  const board = readStudio(o.paths, topic);
  const idx = board.items.findIndex((i) => i.id === ideaId);
  if (idx < 0) return false;
  const validChannels = board.availableChannels?.map((c) => c.id) ?? [topic];
  const payload = await generateSeedNudge(o, topic, board.items[idx]!, validChannels);
  if (!payload) return false;

  const fresh = readStudio(o.paths, topic);
  const fIdx = fresh.items.findIndex((i) => i.id === ideaId);
  if (fIdx < 0) return false;
  fresh.items[fIdx] = applyPayloadToItem(fresh.items[fIdx]!, payload, Boolean(fresh.shared));
  await saveStudio(o, topic, fresh, { skipGCal: true });
  void pushMobileAgenda(o, topic).catch(() => {});
  await o.reload(true).catch(() => {});
  return true;
}

/** Da un empujón corto en paralelo a todas las ideas pendientes en la cola (hasta `maxCount`), sin duplicar ejecuciones concurrentes. */
export async function nudgeRawSeeds(o: Office, topic: string, maxCount = 50): Promise<number> {
  const lockKey = o.paths.root;
  const existing = activeNudgeRuns.get(lockKey);
  if (existing) return existing;

  const run = (async () => {
    const board = readStudio(o.paths, topic);
    const targets = board.items.filter(needsIdeaNudge).slice(0, maxCount);
    if (!targets.length) return 0;
    const validChannels = board.availableChannels?.map((c) => c.id) ?? [topic];

    const results = new Map<string, NudgePayload>();
    for (let i = 0; i < targets.length; i += BATCH_CONCURRENCY) {
      const chunk = targets.slice(i, i + BATCH_CONCURRENCY);
      const settled = await Promise.all(
        chunk.map(async (item) => {
          try {
            const payload = await generateSeedNudge(o, topic, item, validChannels);
            return payload ? ([item.id, payload] as const) : null;
          } catch (err) {
            // Si es el primer lote y falló por presupuesto o llave, propaga el error
            if (i === 0 && results.size === 0) throw err;
            return null;
          }
        }),
      );
      for (const pair of settled) {
        if (pair) results.set(pair[0], pair[1]);
      }
    }
    if (!results.size) return 0;

    const fresh = readStudio(o.paths, topic);
    let count = 0;
    fresh.items = fresh.items.map((item) => {
      const p = results.get(item.id);
      if (!p) return item;
      count++;
      return applyPayloadToItem(item, p, Boolean(fresh.shared));
    });
    if (count > 0) {
      await saveStudio(o, topic, fresh, { skipGCal: true });
      void pushMobileAgenda(o, topic).catch(() => {});
      await o.reload(true).catch(() => {});
    }
    return count;
  })();

  activeNudgeRuns.set(lockKey, run);
  try {
    return await run;
  } finally {
    activeNudgeRuns.delete(lockKey);
  }
}

// ---------------------------------------------------------------------------
// Casilla separada de Sugerencias del Equipo (Investigador + Showrunner)

function parseSuggestionsJson(
  raw: string,
  validChannels: readonly string[],
  fallbackChannel: string,
): Array<Omit<StudioSuggestion, "id" | "createdAt">> {
  try {
    const cleaned = raw.trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start < 0 || end <= start) return [];
    const arr = JSON.parse(cleaned.slice(start, end + 1)) as unknown[];
    if (!Array.isArray(arr)) return [];
    const allowed = new Set(validChannels);
    const out: Array<Omit<StudioSuggestion, "id" | "createdAt">> = [];

    for (const entry of arr) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Record<string, unknown>;
      const title = typeof obj.title === "string" ? obj.title.replace(/\s+/g, " ").trim().slice(0, 180) : "";
      const spark = typeof obj.spark === "string" ? obj.spark.replace(/\s+/g, " ").trim().slice(0, 320) : "";
      if (title.length < 4 || !spark) continue;
      const inspiredBy = typeof obj.inspiredBy === "string" ? obj.inspiredBy.replace(/\s+/g, " ").trim().slice(0, 220) : "";
      const question = typeof obj.question === "string" ? obj.question.replace(/\s+/g, " ").trim().slice(0, 220) : "";
      const rawChannels = Array.isArray(obj.channels)
        ? obj.channels.filter((c): c is string => typeof c === "string").map((c) => c.trim().toLowerCase()).filter((c) => allowed.has(c))
        : [];
      const channels = rawChannels.length ? rawChannels : allowed.has(fallbackChannel) ? [fallbackChannel] : [...allowed].slice(0, 1);
      const rawGroup = typeof obj.group === "string" ? obj.group.trim().slice(0, 80) : "";
      const group = autoCategorize(title, spark, rawGroup);
      const agentRole: "researcher" | "manager" = obj.agentRole === "manager" ? "manager" : "researcher";
      out.push({
        title,
        spark,
        inspiredBy: inspiredBy || "Hila temas recientes de tu banco con tu estilo conversacional",
        ...(question ? { question } : {}),
        group,
        channels,
        agentRole,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Genera un lote nuevo de ideas sugeridas (por defecto 4) en la casilla separada,
 * cruzando la Biblia Personal Viva del creador con los temas ya trabajados y las
 * semillas actuales de su banco, sin repetir ideas existentes ni descartadas.
 */
export async function suggestIdeasBatch(
  o: Office,
  topic: string,
  opts: { focus?: string; channel?: string; count?: number } = {},
): Promise<StudioSuggestion[]> {
  const money = o.money();
  if (money && (money.leftTodayUsd < 0.02 || money.leftMonthUsd < 0.02)) {
    throw new Error("alcanzaste tu límite de presupuesto disponible hoy para generar nuevas sugerencias");
  }

  const count = Math.max(2, Math.min(6, opts.count ?? 4));
  const board = readStudio(o.paths, topic);
  const validChannels = board.availableChannels?.map((c) => c.id) ?? [topic];

  let model: string = DEFAULT_SUGGEST_MODEL;
  try {
    model = loadProject(o.paths, topic).config.team.manager.model || DEFAULT_SUGGEST_MODEL;
  } catch {
    model = DEFAULT_SUGGEST_MODEL;
  }

  let bibleDigest = "";
  try {
    const bible = await readCreatorBible(o, topic);
    bibleDigest = bible.text.slice(0, 2600);
  } catch {
    bibleDigest = "";
  }

  const activeWorked = board.items
    .filter((i) => i.status === "pipeline" || i.status === "filmed" || i.status === "published")
    .slice(0, 16)
    .map((i) => {
      const noteClean = i.note.replace(/\s+/g, " ").replace(/^capturada desde el celular$/i, "").trim().slice(0, 140);
      return `- [${i.group || "General"}] ${i.title}${noteClean ? ` — (${noteClean})` : ""}`;
    })
    .join("\n");

  const seedThemes = board.items
    .filter((i) => i.status === "seed")
    .slice(0, 36)
    .map((i) => {
      const noteClean = i.note.replace(/\s+/g, " ").replace(/^capturada desde el celular$/i, "").trim().slice(0, 90);
      return `- [${i.group || "General"}] ${i.title}${noteClean ? ` — (${noteClean})` : ""}`;
    })
    .join("\n");

  const forbiddenTitles = [
    ...board.items.map((i) => i.title),
    ...(board.suggestions ?? []).map((s) => s.title),
    ...(board.dismissedSuggestions ?? []),
  ]
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 90);

  const targetChannelNote =
    opts.channel && opts.channel !== "all" && validChannels.includes(opts.channel)
      ? opts.channel === "oiga-esto"
        ? `Enfoca TODAS las ${count} ideas específicamente para el canal "oiga-esto" (Reels/TikTok vertical ágil de 45 a 90s: curiosidades cotidianas, psicología aplicada, crónicas cortas o fenómenos con gancho inmediato).`
        : opts.channel === "zorak-d"
          ? `Enfoca TODAS las ${count} ideas específicamente para el canal "zorak-d" (ZorakD en YouTube largo horizontal de 10 a 40 min: ensayos narrativos, inmersión profunda, tecnología, gaming o crónicas con varias capas).`
          : `Enfoca las ideas para el canal "${opts.channel}".`
      : `Prioriza "oiga-esto" (vertical 45-90s, prioridad actual del creador) en 2 o 3 ideas, e incluye 1 o 2 ideas con gran potencial para "zorak-d" (YouTube largo) o para ambos canales.`;

  const focusHint = (opts.focus ?? "").trim();

  const prompt = [
    `Actúas como la dupla creativa del estudio del creador: el Investigador ("researcher", experto en hallar fenómenos curiosos, sesgos psicológicos, mecanismos ocultos de tecnología/ciudad y conexiones inesperadas) y el Showrunner ("manager", experto en convertir conversaciones cotidianas, hobbies, viajes y vivencias reales del creador en historias memorables).`,
    `El creador quiere ${count} IDEAS NUEVAS sugeridas en su casilla privada de inspiración, que estén en total sintonía con:`,
    `1) Quién es él, cómo habla, dónde vive y qué hace (su Biblia Personal).`,
    `2) Los temas, fenómenos, conversaciones y crónicas que YA ha venido trabajando o guardando en su Banco de Ideas (para expandir ese universo temático hacia ángulos hermanos, preguntas nuevas o fenómenos conectados, SIN repetir ni parafrasear ideas que ya tenga).`,
    targetChannelNote,
    focusHint
      ? `\nRumbo o antojo específico pedido hoy por el creador (interpreta errores fonéticos si dictó por voz): "${focusHint}"`
      : "",
    bibleDigest ? `\n=== BIBLIA PERSONAL DEL CREADOR ===\n${bibleDigest}` : "",
    activeWorked ? `\n=== IDEAS EN FOCO / TRABAJADAS RECIENTEMENTE ===\n${activeWorked}` : "",
    seedThemes ? `\n=== OTROS TEMAS Y SEMILLAS EN SU BANCO ===\n${seedThemes}` : "",
    forbiddenTitles.length
      ? `\n=== PROHIBIDO REPETIR O PARAFRASEAR ESTOS TÍTULOS YA EXISTENTES O DESCARTADOS ===\n${forbiddenTitles.join(" | ")}`
      : "",
    `\nReglas de calidad para cada sugerencia:`,
    `- "title": Título natural, conversacional e intrigante (como nace una buena conversación entre amigos o una observación aguda, NO títulos robóticos ni clickbait genérico).`,
    `- "spark": 1 o 2 frases cortas (~22-38 palabras) aterrizando cuál sería el ángulo concreto, contraste o giro interesante del video.`,
    `- "inspiredBy": 1 frase muy breve (~10-18 palabras) explicando de qué cruce nace (ej. "Conecta tu interés en [tema X del banco] con [detalle real de su Biblia]").`,
    `- "question": 1 pregunta corta disparadora (~12-18 palabras) por si decide grabarle nota de voz al guardarla.`,
    `- "channels": array usando solo ${JSON.stringify(validChannels)}.`,
    `- "group": una de ["Tecnología", "Psicología y curiosidades", "Viajes y crónicas", "Ciudad y vida urbana", "Stand-up / Cotidiano", "Gaming y cultura pop", "Ficción y narrativa"].`,
    `- "agentRole": alterna entre "researcher" (hallazgos/fenómenos/ciencia cotidiana) y "manager" (observación personal/conversación/crónica).`,
    `\nResponde ÚNICAMENTE un array JSON válido sin markdown ni texto adicional:`,
    `[{"title":"...","spark":"...","inspiredBy":"...","question":"...","channels":["..."],"group":"...","agentRole":"researcher"}]`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await o.client.messages.create({
    model,
    max_tokens: 1100,
    messages: [{ role: "user", content: prompt }],
  });

  let rawText = "";
  for (const b of res.content) {
    if (b.type === "text") {
      rawText = b.text;
      break;
    }
  }
  const parsed = rawText ? parseSuggestionsJson(rawText, validChannels, topic) : [];
  if (!parsed.length) return [];

  const fresh = readStudio(o.paths, topic);
  const existingTitles = new Set([
    ...fresh.items.map((i) => i.title.trim().toLowerCase()),
    ...(fresh.suggestions ?? []).map((s) => s.title.trim().toLowerCase()),
    ...(fresh.dismissedSuggestions ?? []).map((t) => t.trim().toLowerCase()),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const created: StudioSuggestion[] = [];
  let seq = 0;
  for (const item of parsed) {
    const key = item.title.trim().toLowerCase();
    if (existingTitles.has(key)) continue;
    existingTitles.add(key);
    created.push({
      ...item,
      id: `sug-${Date.now().toString(36)}-${++seq}`,
      createdAt: today,
    });
  }

  if (!created.length) return [];
  fresh.suggestions = [...created, ...(fresh.suggestions ?? [])].slice(0, 30);
  await saveStudio(o, topic, fresh, { skipGCal: true });
  await o.reload(true).catch(() => {});
  return created;
}

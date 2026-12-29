import type { Office } from "./office.ts";
import { autoCategorize, pushMobileAgenda, readCreatorBible, readStudio, saveStudio } from "./content.ts";
import type { StudioItem } from "./types.ts";

const NUDGE_MODEL = "claude-haiku-4-5";

export function isBlankSeed(item: StudioItem): boolean {
  if (item.status === "discarded" || item.status === "published") return false;
  if (item.stage !== "idea") return false;
  const n = (item.note ?? "").trim();
  if (!n || /^capturada desde el celular$/i.test(n)) return true;
  if (n.includes("💡") || n.includes("Empujón")) return false;
  return n.length < 28;
}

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
    `Tu tarea es darle un "empujoncito" MUY CORTO (máximo 2 líneas breves, sin muros de texto ni guiones) para que deje de ser una semilla fría y le dé ganas de desarrollarla:`,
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
    group: keepGroup ? prev.group : autoCategorize(prev.title, nextNote, payload.group),
    ...(shared && !keepChannels && payload.channels.length ? { channels: payload.channels } : {}),
    ...(payload.question && (!prev.questions || prev.questions.length === 0) ? { questions: [payload.question] } : {}),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

/** Genera en ~1.5s (~$0.001 con Haiku) un empujón corto de 2 líneas para una semilla específica. */
export async function nudgeSingleIdea(o: Office, topic: string, ideaId: string): Promise<boolean> {
  const board = readStudio(o.paths, topic);
  const idx = board.items.findIndex((i) => i.id === ideaId);
  if (idx < 0) return false;
  const validChannels = board.availableChannels?.map((c) => c.id) ?? [topic];
  const payload = await generateSeedNudge(o, topic, board.items[idx]!, validChannels);
  if (!payload) return false;

  // Re-read latest board before writing so concurrent edits aren't lost.
  const fresh = readStudio(o.paths, topic);
  const fIdx = fresh.items.findIndex((i) => i.id === ideaId);
  if (fIdx < 0) return false;
  fresh.items[fIdx] = applyPayloadToItem(fresh.items[fIdx]!, payload, Boolean(fresh.shared));
  await saveStudio(o, topic, fresh, { skipGCal: true });
  void pushMobileAgenda(o, topic).catch(() => {});
  await o.reload(true).catch(() => {});
  return true;
}

/** Da un empujón corto a hasta `maxCount` semillas crudas que aún no tengan desarrollo (~$0.001 cada una). */
export async function nudgeRawSeeds(o: Office, topic: string, maxCount = 5): Promise<number> {
  const board = readStudio(o.paths, topic);
  const targets = board.items.filter(isBlankSeed).slice(0, maxCount);
  if (!targets.length) return 0;
  const validChannels = board.availableChannels?.map((c) => c.id) ?? [topic];

  const results = new Map<string, NudgePayload>();
  for (const item of targets) {
    const payload = await generateSeedNudge(o, topic, item, validChannels);
    if (payload) results.set(item.id, payload);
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
}

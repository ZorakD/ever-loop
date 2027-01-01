import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { listTopics, readLab } from "../../src/config/load.ts";
import type { Paths } from "../../src/paths.ts";
import { returnTo, siteOf } from "../../src/site.ts";
import { activeTopic } from "../../src/topics.ts";
import { pushMobileAgenda, readStudio, saveStudio } from "./content.ts";
import type { Office } from "./office.ts";
import type { ContentDates, GCalInfo, StudioItem } from "./types.ts";

/**
 * Isolated 2-way Google Calendar integration for EverLoop Studio.
 *
 * Privacy & calendar-safety guarantee:
 * Uses ONLY the restricted OAuth scope `https://www.googleapis.com/auth/calendar.app.created`.
 * Google's servers enforce that this token can ONLY create a dedicated secondary
 * calendar ("EverLoop · Contenidos") and manage events inside that secondary
 * calendar — it can NEVER read, modify, or delete the owner's primary calendar
 * or any other personal/work calendars.
 */

export const GCAL_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
export const GCAL_API_SERVICE = "calendar-json.googleapis.com";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GCAL_API_BASE = "https://www.googleapis.com/calendar/v3";
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface DesktopGoogleKey {
  id: string;
  secret: string;
  project: string;
}

interface LedgerEntry {
  eventId: string;
  date: string;
  summary: string;
}

interface GCalStateFile {
  key?: DesktopGoogleKey;
  sharedWebOAuth?: boolean;
  refresh?: string;
  calendarId?: string;
  calendarSummary?: string;
  lastSyncedAt?: string;
  ledger?: Record<string, LedgerEntry>;
}

export interface GCalNet {
  fetcher?: typeof fetch;
}

interface CachedAccess {
  token: string;
  expiresAtMs: number;
}

const accessCache = new Map<string, CachedAccess>();
const verifiedCalendars = new Map<string, { summary: string; verifiedAtMs: number }>();
let activeSignIn: { url: string; cancel(): void } | null = null;

function gcalFile(paths: Paths): string {
  return join(paths.state, "gcal.json");
}

function readGCalFile(paths: Paths): GCalStateFile {
  const file = gcalFile(paths);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as GCalStateFile;
  } catch {
    return {};
  }
}

function writeGCalFile(paths: Paths, data: GCalStateFile): void {
  const file = gcalFile(paths);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows ignores POSIX mode bits.
  }
}

export function gcalEnableUrl(project: string): string {
  return `https://console.cloud.google.com/apis/library/${GCAL_API_SERVICE}?project=${encodeURIComponent(project)}`;
}

function labTimeZone(paths: Paths): string {
  const raw = readLab(paths);
  if (raw) {
    try {
      const parsed = parseYaml(raw) as { schedule?: { timezone?: unknown } } | null;
      if (typeof parsed?.schedule?.timezone === "string" && parsed.schedule.timezone.trim()) {
        return parsed.schedule.timezone.trim();
      }
    } catch {}
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Bogota";
}

export function parseDesktopKey(text: string, site = siteOf()): DesktopGoogleKey {
  let file: { installed?: Record<string, unknown>; web?: Record<string, unknown>; type?: unknown };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new Error("Ese archivo no es el JSON descargado de Google (su nombre empieza por client_secret y termina en .json).");
  }
  if (site) {
    if (file?.installed) {
      throw new Error('Esa llave es de tipo "Aplicación de escritorio". En la versión web (Vercel), crea una eligiendo "Aplicación web" (Web application).');
    }
    if (file?.type === "service_account") {
      throw new Error('Esa llave es de una cuenta de servicio. Crea un cliente OAuth de tipo "Aplicación web" (Web application).');
    }
  } else {
    if (file?.web) {
      throw new Error('Esa llave es de tipo "Aplicación web". Crea una eligiendo "Aplicación de escritorio" (Desktop app).');
    }
    if (file?.type === "service_account") {
      throw new Error('Esa llave es de una cuenta de servicio. Crea un cliente OAuth de tipo "Aplicación de escritorio" (Desktop app).');
    }
  }
  const block = site ? file?.web : file?.installed;
  const { client_id: id, client_secret: secret, project_id: project, redirect_uris: uris } = block ?? {};
  if (
    typeof id !== "string" ||
    !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id) ||
    typeof secret !== "string" ||
    !secret ||
    typeof project !== "string" ||
    !/^[a-z0-9:.-]+$/i.test(project)
  ) {
    throw new Error("Al archivo JSON le faltan datos del cliente OAuth. Descárgalo de nuevo desde Google Cloud.");
  }
  if (site) {
    const expectedUri = returnTo(site);
    if (!Array.isArray(uris) || !uris.includes(expectedUri)) {
      throw new Error(`A esa llave le falta la dirección de retorno autorizada (${expectedUri}) en Google Cloud.`);
    }
  }
  return { id, secret, project };
}

export function saveGCalKey(paths: Paths, jsonText: string): DesktopGoogleKey {
  const key = parseDesktopKey(jsonText);
  activeSignIn?.cancel();
  activeSignIn = null;
  writeGCalFile(paths, { key });
  return key;
}

export async function disconnectGCal(paths: Paths, net: GCalNet = {}): Promise<void> {
  activeSignIn?.cancel();
  activeSignIn = null;
  verifiedCalendars.clear();
  const cur = readGCalFile(paths);
  if (cur.refresh) {
    accessCache.delete(cur.refresh);
    await (net.fetcher ?? fetch)(GOOGLE_REVOKE_URL, {
      method: "POST",
      body: new URLSearchParams({ token: cur.refresh }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
  }
  const file = gcalFile(paths);
  if (existsSync(file)) {
    try {
      unlinkSync(file);
    } catch {}
  }
}

async function exchangeToken(
  net: GCalNet,
  form: Record<string, string>,
): Promise<{ access: string; expiresAtMs: number; refresh?: string }> {
  let res: Response;
  try {
    res = await (net.fetcher ?? fetch)(GOOGLE_TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("No se pudo conectar con Google. Revisa tu conexión a internet.");
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || typeof body?.access_token !== "string") {
    if (body?.error === "invalid_grant") {
      throw new Error("La sesión de Google venció o fue revocada. Vuelve a iniciar sesión con Google.");
    }
    if (body?.error === "invalid_client" || body?.error === "deleted_client") {
      throw new Error("Google ya no reconoce el archivo JSON OAuth. Sube uno nuevo.");
    }
    throw new Error(`Google rechazó la autenticación (${String(body?.error_description ?? body?.error ?? res.status)}).`);
  }
  if (typeof body.scope === "string" && !body.scope.split(" ").includes(GCAL_SCOPE)) {
    throw new Error("Faltó marcar la casilla de permiso para crear el calendario secundario de EverLoop. Intenta iniciar sesión de nuevo.");
  }
  return {
    access: body.access_token,
    expiresAtMs: Date.now() + Number(body.expires_in ?? 3600) * 1000,
    ...(typeof body.refresh_token === "string" ? { refresh: body.refresh_token } : {}),
  };
}

async function detectSharedGCalClientId(net: GCalNet = {}): Promise<string | null> {
  if (!siteOf()) return null;
  try {
    const res = await (net.fetcher ?? fetch)("/api/google-oauth", { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const data = (await res.json()) as { configured?: boolean; clientId?: string | null };
    return data.configured && data.clientId ? data.clientId : null;
  } catch {
    return null;
  }
}

async function accessTokenFor(paths: Paths, net: GCalNet = {}): Promise<string> {
  const state = readGCalFile(paths);
  if ((!state.key && !state.sharedWebOAuth) || !state.refresh) throw new Error("Google Calendar aún no está conectado.");
  const cached = accessCache.get(state.refresh);
  if (cached && cached.expiresAtMs - Date.now() > 4 * 60_000) return cached.token;
  const endpoint = state.sharedWebOAuth && siteOf() ? "/api/google-oauth" : GOOGLE_TOKEN_URL;
  const form: Record<string, string> =
    state.sharedWebOAuth && siteOf()
      ? { grant_type: "refresh_token", refresh_token: state.refresh }
      : {
          grant_type: "refresh_token",
          refresh_token: state.refresh,
          client_id: state.key!.id,
          client_secret: state.key!.secret,
        };
  let res: Response;
  try {
    res = await (net.fetcher ?? fetch)(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("No se pudo conectar con Google. Revisa tu conexión a internet.");
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || typeof body?.access_token !== "string") {
    throw new Error(`Google rechazó renovar la sesión (${String(body?.error_description ?? body?.error ?? res.status)}).`);
  }
  const expiresAtMs = Date.now() + Number(body.expires_in ?? 3600) * 1000;
  accessCache.set(state.refresh, { token: body.access_token, expiresAtMs });
  return body.access_token;
}

const callbackHtml = (title: string, text: string) => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>:root{color-scheme:dark}body{display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;font:17px/1.5 system-ui,sans-serif;background:#171412;color:#f6f1ea}div{max-width:420px;background:#221e1b;border:1px solid rgba(255,245,232,.12);border-radius:20px;padding:26px}h1{margin:0 0 8px;font-size:23px;color:#f2a24c}p{margin:0;color:#c7bdb2}</style>
<div><h1>${title}</h1><p>${text}</p></div></html>`;

/** Starts a local loopback or Vercel Web PKCE sign-in and returns Google's authorization URL to open in a browser tab. */
export async function startGCalSignIn(o: Office, net: GCalNet = {}): Promise<string> {
  const cur = readGCalFile(o.paths);
  const site = siteOf();
  const sharedClientId = site ? await detectSharedGCalClientId(net) : null;
  if (!cur.key && !sharedClientId) throw new Error("Primero sube el archivo JSON de cliente OAuth de Google en el Paso 1.");
  if (activeSignIn) return activeSignIn.url;

  const key = cur.key;
  const useShared = Boolean(sharedClientId);
  const clientId = sharedClientId ?? key!.id;
  const stateToken = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const server = createServer();
  await new Promise<void>((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
  const redirectUri = site ? returnTo(site) : `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const expectedHost = new URL(redirectUri).host;

  const closeAll = () => {
    clearTimeout(timer);
    activeSignIn = null;
    try {
      server.close();
    } catch {}
  };
  const timer = setTimeout(closeAll, SIGN_IN_TIMEOUT_MS);
  timer.unref?.();

  server.on("request", (req, res) => {
    const q = new URL(req.url ?? "/", redirectUri).searchParams;
    const reply = (status: number, title: string, text: string) =>
      res
        .writeHead(status, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
          "Referrer-Policy": "no-referrer",
          Connection: "close",
        })
        .end(callbackHtml(title, text));

    if (req.method !== "GET" || req.headers.host !== expectedHost || q.get("state") !== stateToken) {
      return void reply(404, "Enlace inválido", "Vuelve a EverLoop Studio.");
    }
    const code = q.get("code");
    if (!code) {
      reply(200, "No se conectó", "No autorizaste el acceso. Puedes cerrar esta pestaña y volver a intentarlo en EverLoop Studio.");
      closeAll();
      return;
    }
    const finishPromise =
      useShared && site
        ? (net.fetcher ?? fetch)("/api/google-oauth", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: redirectUri,
              code_verifier: verifier,
            }),
          }).then(async (r) => {
            const b = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string };
            if (!r.ok || !b.access_token) throw new Error(b.error_description ?? "No se pudo completar el inicio de sesión.");
            return { access: b.access_token, expiresAtMs: Date.now() + Number(b.expires_in ?? 3600) * 1000, refresh: b.refresh_token };
          })
        : exchangeToken(net, {
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: key!.id,
            client_secret: key!.secret,
            code_verifier: verifier,
          });

    finishPromise
      .then(async (tok) => {
        if (!tok.refresh) throw new Error("Google no entregó token persistente; intenta de nuevo.");
        accessCache.set(tok.refresh, { token: tok.access, expiresAtMs: tok.expiresAtMs });
        const latest = readGCalFile(o.paths);
        writeGCalFile(o.paths, { ...latest, ...(key ? { key } : {}), sharedWebOAuth: useShared, refresh: tok.refresh });
        reply(
          200,
          "¡Google Calendar conectado!",
          "Ya puedes cerrar esta pestaña y volver a EverLoop Studio. Tus calendarios personales siguen 100% separados.",
        );
        closeAll();
        // Attempt automatic secondary calendar provisioning + initial sync in the background.
        const defaultTopic = activeTopic(o.paths) ?? listTopics(o.paths)[0];
        if (defaultTopic) await syncGoogleCalendar(o, defaultTopic, net).catch(() => {});
      })
      .catch((err: Error) => {
        reply(200, "Error al conectar", err.message || "Vuelve a EverLoop Studio para ver el detalle.");
        closeAll();
      });
  });

  const url = `${GOOGLE_AUTH_URL}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GCAL_SCOPE,
    state: stateToken,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent",
  })}`;

  activeSignIn = { url, cancel: closeAll };
  return url;
}

class GCalApiDisabledError extends Error {
  constructor(project: string) {
    super(`Falta activar Google Calendar API en tu proyecto "${project}" (toma 1 clic).`);
  }
}

async function gcalRequest<T>(
  paths: Paths,
  path: string,
  init: RequestInit = {},
  net: GCalNet = {},
): Promise<{ status: number; data: T | null }> {
  const token = await accessTokenFor(paths, net);
  const state = readGCalFile(paths);
  const res = await (net.fetcher ?? fetch)(`${GCAL_API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 204) return { status: 204, data: null };
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errText = JSON.stringify(data ?? {});
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used in project/i.test(errText)) {
      throw new GCalApiDisabledError(state.key?.project ?? "Google Cloud");
    }
    if (res.status === 404) return { status: 404, data: null };
    const msg = (data?.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
    throw new Error(`Google Calendar respondió: ${msg}`);
  }
  return { status: res.status, data: data as T };
}

/** Creates (once) the isolated secondary calendar "EverLoop · Contenidos". Never touches `primary`. */
export async function ensureSecondaryCalendar(o: Office, net: GCalNet = {}): Promise<{ calendarId: string; summary: string }> {
  const state = readGCalFile(o.paths);
  if (state.calendarId) {
    const cached = verifiedCalendars.get(state.calendarId);
    if (cached && Date.now() - cached.verifiedAtMs < 5 * 60_000 && !net.fetcher) {
      return { calendarId: state.calendarId, summary: cached.summary };
    }
    const check = await gcalRequest<{ id?: string; summary?: string }>(
      o.paths,
      `/calendars/${encodeURIComponent(state.calendarId)}`,
      {},
      net,
    );
    if (check.status === 200 && check.data?.id) {
      const summary = check.data.summary ?? state.calendarSummary ?? "EverLoop · Contenidos";
      verifiedCalendars.set(check.data.id, { summary, verifiedAtMs: Date.now() });
      return { calendarId: check.data.id, summary };
    }
    verifiedCalendars.delete(state.calendarId);
  }

  const summary = "EverLoop · Contenidos";
  const timeZone = labTimeZone(o.paths);
  const created = await gcalRequest<{ id: string; summary: string }>(
    o.paths,
    "/calendars",
    {
      method: "POST",
      body: JSON.stringify({
        summary,
        description: "Calendario editorial independiente de EverLoop Studio (Guion, Grabación, Edición y Publicación). No afecta tus otros calendarios.",
        timeZone,
      }),
    },
    net,
  );
  if (!created.data?.id) throw new Error("Google Calendar no devolvió el ID del nuevo calendario secundario.");
  const next: GCalStateFile = {
    ...readGCalFile(o.paths),
    calendarId: created.data.id,
    calendarSummary: created.data.summary || summary,
    ledger: {},
  };
  writeGCalFile(o.paths, next);
  return { calendarId: created.data.id, summary: next.calendarSummary! };
}

const MILESTONE_META: Record<keyof ContentDates, { label: string; icon: string; colorId: string }> = {
  script: { label: "Guion", icon: "📝", colorId: "1" },
  shoot: { label: "Grabación", icon: "🎬", colorId: "6" },
  edit: { label: "Edición", icon: "✂️", colorId: "7" },
  publish: { label: "Publicación", icon: "🚀", colorId: "10" },
};

const MILESTONE_KEYS = ["script", "shoot", "edit", "publish"] as const satisfies readonly (keyof ContentDates)[];

function channelSuffix(item: StudioItem, channelMap: Map<string, string>): string {
  const ch = item.channels ?? [];
  if (!ch.length) return "";
  return ` [${ch.map((id) => channelMap.get(id) ?? id).join(" + ")}]`;
}

function eventPayload(item: StudioItem, kind: keyof ContentDates, date: string, timeZone: string, channelMap: Map<string, string>) {
  const meta = MILESTONE_META[kind];
  const done = item.status === "published" || (kind === "shoot" && item.status === "filmed");
  const summary = `${done ? "✓ " : ""}${meta.icon} ${meta.label}: ${item.title}${channelSuffix(item, channelMap)}`;
  const descriptionLines = [
    `Hito: ${meta.label}`,
    `Pieza: ${item.title}`,
    ...(item.channels?.length ? [`Canal: ${item.channels.map((id) => channelMap.get(id) ?? id).join(" + ")}`] : []),
    ...(item.nextStep ? [`Próximo paso: ${item.nextStep}`] : []),
    ...(item.note ? ["", item.note] : []),
  ];
  return {
    summary,
    description: descriptionLines.join("\n"),
    colorId: meta.colorId,
    transparency: "transparent",
    start: { dateTime: `${date}T07:00:00`, timeZone },
    end: { dateTime: `${date}T08:00:00`, timeZone },
    // 840 minutes before 07:00 AM = 5:00 PM the day before; 0 minutes = 7:00 AM on the day!
    reminders: {
      useDefault: false,
      overrides: [
        { method: "popup", minutes: 840 },
        { method: "popup", minutes: 0 },
      ],
    },
    extendedProperties: {
      private: {
        everloopItemId: item.id,
        everloopMilestone: kind,
      },
    },
  };
}

interface RemoteGCalEvent {
  id: string;
  status?: string;
  summary?: string;
  start?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: { everloopItemId?: string; everloopMilestone?: string } };
}

function extractIsoDate(ev: RemoteGCalEvent): string | null {
  const raw = ev.start?.dateTime?.slice(0, 10) ?? ev.start?.date?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

/**
 * Full 2-way sync between EverLoop Studio and the isolated secondary Google Calendar:
 * 1. Pulls date moves (drag & drop) or deletions made directly inside Google Calendar.
 * 2. Pushes new/updated/cleared milestones from EverLoop Studio to Google Calendar.
 */
export async function syncGoogleCalendar(
  o: Office,
  topic: string,
  net: GCalNet = {},
  opts: { pushOnly?: boolean } = {},
): Promise<{ pulled: number; pushed: number; removed: number; calendarSummary: string }> {
  const { calendarId, summary: calendarSummary } = await ensureSecondaryCalendar(o, net);
  const encCal = encodeURIComponent(calendarId);
  const timeZone = labTimeZone(o.paths);

  const listRes = await gcalRequest<{ items?: RemoteGCalEvent[] }>(
    o.paths,
    `/calendars/${encCal}/events?showDeleted=true&singleEvents=false&maxResults=2500`,
    {},
    net,
  );
  const remoteItems = listRes.data?.items ?? [];
  const remoteByKey = new Map<string, RemoteGCalEvent>();
  const remoteById = new Map<string, RemoteGCalEvent>();
  for (const ev of remoteItems) {
    if (!ev?.id) continue;
    remoteById.set(ev.id, ev);
    const itemId = ev.extendedProperties?.private?.everloopItemId;
    const kind = ev.extendedProperties?.private?.everloopMilestone;
    if (itemId && kind) {
      // Prefer active (non-cancelled) event if multiple exist for the same key.
      const k = `${itemId}:${kind}`;
      const prev = remoteByKey.get(k);
      if (!prev || prev.status === "cancelled") remoteByKey.set(k, ev);
    }
  }

  const state = readGCalFile(o.paths);
  const ledger: Record<string, LedgerEntry> = { ...(state.ledger ?? {}) };
  const board = readStudio(o.paths, topic);
  const channelMap = new Map((board.availableChannels ?? []).map((c) => [c.id, c.label]));
  const today = new Date().toISOString().slice(0, 10);

  let pulled = 0;
  if (!opts.pushOnly) {
    for (const [key, prev] of Object.entries(ledger)) {
      const [itemId, kindRaw] = key.split(":");
      const kind = kindRaw as keyof ContentDates;
      if (!itemId || !MILESTONE_KEYS.includes(kind)) continue;
      const item = board.items.find((i) => i.id === itemId && i.status !== "discarded");
      if (!item) continue;
      const localDate = item.dates[kind] ?? "";
      // Only pull from Google Calendar if the local date still matches what we last synced
      // (meaning the edit happened inside Google Calendar, not locally in EverLoop).
      if (localDate !== prev.date) continue;

      const remote = remoteById.get(prev.eventId) ?? remoteByKey.get(key);
      if (!remote) continue;
      if (remote.status === "cancelled") {
        delete item.dates[kind];
        item.updatedAt = today;
        delete ledger[key];
        pulled++;
      } else {
        const remoteDate = extractIsoDate(remote);
        if (remoteDate && remoteDate !== prev.date) {
          item.dates[kind] = remoteDate;
          item.updatedAt = today;
          ledger[key] = { eventId: remote.id, date: remoteDate, summary: remote.summary ?? prev.summary };
          pulled++;
        }
      }
    }
    if (pulled > 0) {
      await saveStudio(o, topic, board, { skipGCal: true });
      void pushMobileAgenda(o, topic).catch(() => {});
    }
  }

  // Build desired set of milestones from EverLoop board
  const desired = new Map<string, { item: StudioItem; kind: keyof ContentDates; date: string }>();
  for (const item of board.items) {
    if (item.status === "discarded") continue;
    for (const kind of MILESTONE_KEYS) {
      const d = item.dates[kind]?.trim() ?? "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        desired.set(`${item.id}:${kind}`, { item, kind, date: d });
      }
    }
  }

  let pushed = 0;
  for (const [key, { item, kind, date }] of desired.entries()) {
    const payload = eventPayload(item, kind, date, timeZone, channelMap);
    const known = ledger[key];
    const remote = (known && remoteById.get(known.eventId)) ?? remoteByKey.get(key);

    if (remote && remote.status !== "cancelled") {
      const remoteDate = extractIsoDate(remote);
      if (remoteDate === date && remote.summary === payload.summary) {
        ledger[key] = { eventId: remote.id, date, summary: payload.summary };
        continue;
      }
      const patched = await gcalRequest<{ id: string }>(
        o.paths,
        `/calendars/${encCal}/events/${encodeURIComponent(remote.id)}`,
        { method: "PATCH", body: JSON.stringify({ ...payload, status: "confirmed" }) },
        net,
      );
      ledger[key] = { eventId: patched.data?.id ?? remote.id, date, summary: payload.summary };
      pushed++;
    } else {
      const inserted = await gcalRequest<{ id: string }>(
        o.paths,
        `/calendars/${encCal}/events`,
        { method: "POST", body: JSON.stringify(payload) },
        net,
      );
      if (inserted.data?.id) {
        ledger[key] = { eventId: inserted.data.id, date, summary: payload.summary };
        pushed++;
      }
    }
  }

  // Delete events from the secondary calendar when their milestone was cleared or discarded in EverLoop
  let removed = 0;
  const staleEventIds = new Map<string, string>();
  for (const [key, entry] of Object.entries(ledger)) {
    if (!desired.has(key)) staleEventIds.set(entry.eventId, key);
  }
  for (const [key, remote] of remoteByKey.entries()) {
    if (!desired.has(key) && remote.status !== "cancelled") {
      staleEventIds.set(remote.id, key);
    }
  }
  for (const [eventId, key] of staleEventIds.entries()) {
    const r = remoteById.get(eventId);
    if (!r || r.status !== "cancelled") {
      await gcalRequest(o.paths, `/calendars/${encCal}/events/${encodeURIComponent(eventId)}`, { method: "DELETE" }, net).catch(() => {});
      removed++;
    }
    delete ledger[key];
  }

  writeGCalFile(o.paths, {
    ...readGCalFile(o.paths),
    calendarId,
    calendarSummary,
    lastSyncedAt: new Date().toISOString(),
    ledger,
  });

  return { pulled, pushed, removed, calendarSummary };
}

export async function readGCalStatus(o: Office, net: GCalNet = {}): Promise<GCalInfo> {
  const cur = readGCalFile(o.paths);
  const sharedClientId = siteOf() ? await detectSharedGCalClientId(net) : null;
  const project = cur.key?.project ?? null;
  const base: Omit<GCalInfo, "step" | "connected" | "problem"> = {
    signingIn: activeSignIn !== null,
    oneClickAvailable: Boolean(sharedClientId),
    project,
    apiEnableUrl: project ? gcalEnableUrl(project) : null,
    calendarId: cur.calendarId ?? null,
    calendarSummary: cur.calendarSummary ?? null,
    calendarWebUrl: cur.calendarId ? "https://calendar.google.com/calendar/u/0/r" : null,
    lastSyncedAt: cur.lastSyncedAt ?? null,
    syncedCount: Object.keys(cur.ledger ?? {}).length,
  };

  if (!cur.key && !sharedClientId && !cur.sharedWebOAuth) return { ...base, step: "key", connected: false, problem: null };
  if (!cur.refresh) return { ...base, step: "sign-in", connected: false, problem: null };

  try {
    const cal = await ensureSecondaryCalendar(o, net);
    const updated = readGCalFile(o.paths);
    if (!updated.lastSyncedAt) {
      const defaultTopic = activeTopic(o.paths) ?? listTopics(o.paths)[0];
      if (defaultTopic) await syncGoogleCalendar(o, defaultTopic, net).catch(() => {});
    }
    const after = readGCalFile(o.paths);
    return {
      ...base,
      step: "ready",
      connected: true,
      calendarId: cal.calendarId,
      calendarSummary: cal.summary,
      calendarWebUrl: "https://calendar.google.com/calendar/u/0/r",
      lastSyncedAt: after.lastSyncedAt ?? null,
      syncedCount: Object.keys(after.ledger ?? {}).length,
      problem: null,
    };
  } catch (e) {
    if (e instanceof GCalApiDisabledError) {
      return { ...base, step: "api", connected: false, problem: null };
    }
    const msg = (e as Error).message;
    if (/venció|revocada|no reconoce/i.test(msg)) {
      return { ...base, step: "sign-in", connected: false, problem: msg };
    }
    return { ...base, step: cur.calendarId ? "ready" : "api", connected: Boolean(cur.calendarId), problem: msg };
  }
}

export function isGCalReady(paths: Paths): boolean {
  const cur = readGCalFile(paths);
  return Boolean((cur.key || cur.sharedWebOAuth) && cur.refresh && cur.calendarId);
}

const gcalTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleGCalPush(o: Office, topic: string, delayMs = 1_500): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  if (!isGCalReady(o.paths)) return;
  const prev = gcalTimers.get(o.paths.root);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    gcalTimers.delete(o.paths.root);
    void syncGoogleCalendar(o, topic, {}, { pushOnly: true }).catch(() => {});
  }, delayMs);
  timer.unref?.();
  gcalTimers.set(o.paths.root, timer);
}

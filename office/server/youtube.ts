import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { RemoteMemoryBackend } from "../../src/memory/backend.ts";
import type { Paths } from "../../src/paths.ts";
import { readAllStates, readState, writeState } from "../../src/state.ts";
import { returnTo, siteOf } from "../../src/site.ts";
import { parseDesktopKey, type DesktopGoogleKey } from "./gcal.ts";
import type { Office } from "./office.ts";
import type { YouTubeMetricRow, YouTubeMetricsInfo } from "./types.ts";

/**
 * Optional read-only YouTube channel metrics (`youtube.readonly`) so the team
 * can learn from published video views, likes, and comments when the creator
 * explicitly enables `learnFromViews`.
 *
 * - OFF by default (`learnFromViews: false`).
 * - Strictly read-only (`youtube.readonly`): EverLoop can NEVER upload, edit,
 *   or delete any video on the creator's YouTube channel.
 * - Reads real natively-published videos from the channel's `uploads` playlist
 *   that have been live for at least 2 days (`OUT_FOR_MS`).
 * - Cleans `/state/metricas-youtube.md` from Anthropic memory when turned off,
 *   disconnected, or older than 28 days (per YouTube API policy).
 */

export const YT_READONLY_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
export const YT_API_SERVICE = "youtube.googleapis.com";
export const YT_NUMBERS_MEMORY_PATH = "/state/metricas-youtube.md";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const YT_API_BASE = "https://www.googleapis.com/youtube/v3";

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const OUT_FOR_MS = 2 * 86_400_000;
const KEEP_NUMBERS_MS = 28 * 86_400_000;
const MAX_VIDEOS = 20;

interface YouTubeStateFile {
  key?: DesktopGoogleKey;
  /** True when authenticated via Vercel `/api/google-oauth` 1-click shared client. */
  sharedWebOAuth?: boolean;
  refresh?: string;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
  learnFromViews?: boolean;
  lastSyncedAt?: string;
  recentVideos?: YouTubeMetricRow[];
  /** Topic -> ISO timestamp when `/state/metricas-youtube.md` was written. */
  writtenTopics?: Record<string, string>;
}

interface CachedYtToken {
  token: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CachedYtToken>();
let activeYtSignIn: { url: string; cancel(): void } | null = null;

function ytFile(paths: Paths): string {
  return join(paths.state, "youtube.json");
}

function readYtFile(paths: Paths): YouTubeStateFile {
  const file = ytFile(paths);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as YouTubeStateFile;
  } catch {
    return {};
  }
}

function writeYtFile(paths: Paths, data: YouTubeStateFile): void {
  const file = ytFile(paths);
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

/** Reuse the Desktop/Web OAuth key already saved for Google Calendar if YouTube has none yet. */
function effectiveKey(paths: Paths, st: YouTubeStateFile): DesktopGoogleKey | null {
  if (st.key) return st.key;
  const gcalPath = join(paths.state, "gcal.json");
  if (!existsSync(gcalPath)) return null;
  try {
    const gcal = JSON.parse(readFileSync(gcalPath, "utf8")) as { key?: DesktopGoogleKey };
    return gcal.key ?? null;
  } catch {
    return null;
  }
}

export function ytEnableUrl(project: string): string {
  return `https://console.cloud.google.com/apis/library/${YT_API_SERVICE}?project=${encodeURIComponent(project)}`;
}

async function detectSharedWebClientId(fetcher: typeof fetch): Promise<string | null> {
  const site = siteOf();
  if (!site) return null;
  try {
    const res = await fetcher("/api/google-oauth", { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const data = (await res.json()) as { configured?: boolean; clientId?: string | null };
    return data.configured && data.clientId ? data.clientId : null;
  } catch {
    return null;
  }
}

export function saveYouTubeKey(paths: Paths, jsonText: string): DesktopGoogleKey {
  const key = parseDesktopKey(jsonText);
  activeYtSignIn?.cancel();
  activeYtSignIn = null;
  const cur = readYtFile(paths);
  writeYtFile(paths, { ...cur, key, sharedWebOAuth: false });
  return key;
}

async function getAccessToken(paths: Paths, fetcher: typeof fetch = fetch): Promise<string> {
  const st = readYtFile(paths);
  if (!st.refresh) throw new Error("YouTube no está conectado todavía.");
  const cacheKey = `${st.sharedWebOAuth ? "shared" : effectiveKey(paths, st)?.id ?? "none"}:${st.refresh.slice(-12)}`;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.expiresAtMs > Date.now() + 30_000) return hit.token;

  let res: Response;
  if (st.sharedWebOAuth && siteOf()) {
    res = await fetcher("/api/google-oauth", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: st.refresh,
      }),
    });
  } else {
    const key = effectiveKey(paths, st);
    if (!key) throw new Error("Falta la llave OAuth de Google Cloud.");
    res = await fetcher(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: key.id,
        client_secret: key.secret,
        refresh_token: st.refresh,
        grant_type: "refresh_token",
      }),
    });
  }

  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    if (body.error === "invalid_grant") {
      writeYtFile(paths, { key: st.key, learnFromViews: false });
      throw new Error("La sesión de YouTube caducó. Conéctala de nuevo.");
    }
    throw new Error(`Google rechazó renovar el acceso a YouTube (${body.error_description ?? body.error ?? res.status}).`);
  }
  tokenCache.set(cacheKey, {
    token: body.access_token,
    expiresAtMs: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 60) * 1000,
  });
  return body.access_token;
}

async function ytGet<T>(token: string, endpoint: string, params: Record<string, string>, fetcher: typeof fetch): Promise<T> {
  const url = `${YT_API_BASE}/${endpoint}?${new URLSearchParams(params)}`;
  const res = await fetcher(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { code?: number; message?: string; errors?: Array<{ reason?: string }> };
  };
  if (!res.ok) {
    const reasons = (data?.error?.errors ?? []).map((e) => e.reason ?? "");
    if (reasons.includes("accessNotConfigured") || reasons.includes("SERVICE_DISABLED")) {
      const err = new Error("Falta activar YouTube Data API v3 en tu proyecto de Google Cloud.");
      (err as Error & { code?: string }).code = "API_DISABLED";
      throw err;
    }
    throw new Error(data?.error?.message ?? `YouTube respondió ${res.status}`);
  }
  return data;
}

interface YtChannelsResponse {
  items?: Array<{
    id: string;
    snippet?: { title?: string; customUrl?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }>;
}

interface YtPlaylistItemsResponse {
  items?: Array<{
    contentDetails?: { videoId?: string; videoPublishedAt?: string };
  }>;
}

interface YtVideosResponse {
  items?: Array<{
    id: string;
    snippet?: { title?: string; publishedAt?: string };
    statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  }>;
}

export async function fetchYouTubeChannelAndMetrics(
  paths: Paths,
  fetcher: typeof fetch = fetch,
): Promise<{
  channelId: string;
  channelTitle: string;
  channelHandle: string | null;
  videos: YouTubeMetricRow[];
}> {
  const token = await getAccessToken(paths, fetcher);
  const chData = await ytGet<YtChannelsResponse>(
    token,
    "channels",
    { part: "snippet,contentDetails", mine: "true" },
    fetcher,
  );
  const ch = chData.items?.[0];
  if (!ch) {
    throw new Error("Esta cuenta de Google no tiene un canal de YouTube creado todavía.");
  }
  const uploadsId = ch.contentDetails?.relatedPlaylists?.uploads;
  const videos: YouTubeMetricRow[] = [];

  if (uploadsId) {
    const pl = await ytGet<YtPlaylistItemsResponse>(
      token,
      "playlistItems",
      { part: "contentDetails", playlistId: uploadsId, maxResults: String(MAX_VIDEOS) },
      fetcher,
    ).catch(() => ({ items: [] }));

    const ids = (pl.items ?? [])
      .map((it) => it.contentDetails?.videoId)
      .filter((id): id is string => Boolean(id));

    if (ids.length > 0) {
      const vids = await ytGet<YtVideosResponse>(
        token,
        "videos",
        { part: "snippet,statistics", id: ids.join(",") },
        fetcher,
      );
      for (const v of vids.items ?? []) {
        videos.push({
          id: v.id,
          title: v.snippet?.title ?? v.id,
          publishedAt: v.snippet?.publishedAt ?? new Date().toISOString(),
          views: v.statistics?.viewCount !== undefined ? Number(v.statistics.viewCount) : null,
          likes: v.statistics?.likeCount !== undefined ? Number(v.statistics.likeCount) : null,
          comments: v.statistics?.commentCount !== undefined ? Number(v.statistics.commentCount) : null,
        });
      }
      videos.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    }
  }

  return {
    channelId: ch.id,
    channelTitle: ch.snippet?.title ?? "Canal de YouTube",
    channelHandle: ch.snippet?.customUrl ?? null,
    videos,
  };
}

export async function startYouTubeSignIn(
  o: Office,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  if (activeYtSignIn) return activeYtSignIn.url;

  const st = readYtFile(o.paths);
  const site = siteOf();
  const sharedClientId = site ? await detectSharedWebClientId(fetcher) : null;
  const key = effectiveKey(o.paths, st);

  if (!sharedClientId && !key) {
    throw new Error("Configura primero la llave OAuth de Google Cloud (puedes usar la misma de Google Calendar).");
  }

  const clientId = sharedClientId ?? key!.id;
  const useShared = Boolean(sharedClientId);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const stateToken = randomBytes(16).toString("hex");

  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const redirectUri = site ? returnTo(site) : `http://127.0.0.1:${port}`;

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YT_READONLY_SCOPE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent select_account",
    state: stateToken,
  });
  const authUrl = `${GOOGLE_AUTH_URL}?${authParams}`;

  const timer = setTimeout(() => {
    activeYtSignIn?.cancel();
  }, SIGN_IN_TIMEOUT_MS);
  timer.unref?.();

  const cancel = () => {
    clearTimeout(timer);
    activeYtSignIn = null;
    try {
      server.close();
    } catch {}
  };

  server.on("request", async (req, res) => {
    try {
      const u = new URL(req.url ?? "/", redirectUri);
      if (site && u.pathname !== "/google") {
        res.writeHead(404).end();
        return;
      }
      const code = u.searchParams.get("code");
      const gotState = u.searchParams.get("state");
      if (!code || gotState !== stateToken) {
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        res.end("<h2>No se completó la autorización con YouTube. Puedes cerrar esta pestaña.</h2>");
        cancel();
        return;
      }

      let tokenRes: Response;
      if (useShared && site) {
        tokenRes = await fetcher("/api/google-oauth", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            code_verifier: verifier,
            redirect_uri: redirectUri,
          }),
        });
      } else {
        tokenRes = await fetcher(GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: key!.id,
            client_secret: key!.secret,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
            code_verifier: verifier,
          }),
        });
      }

      const tok = (await tokenRes.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string; error_description?: string };
      if (!tokenRes.ok || !tok.refresh_token) {
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        res.end(`<h2>Google no entregó token de lectura (${tok.error_description ?? tokenRes.status}). Intenta de nuevo.</h2>`);
        cancel();
        return;
      }

      const current = readYtFile(o.paths);
      writeYtFile(o.paths, {
        ...current,
        ...(key ? { key } : {}),
        sharedWebOAuth: useShared,
        refresh: tok.refresh_token,
        learnFromViews: current.learnFromViews ?? false,
      });

      try {
        const info = await fetchYouTubeChannelAndMetrics(o.paths, fetcher);
        const latest = readYtFile(o.paths);
        writeYtFile(o.paths, {
          ...latest,
          channelId: info.channelId,
          channelTitle: info.channelTitle,
          channelHandle: info.channelHandle ?? undefined,
          recentVideos: info.videos,
          lastSyncedAt: new Date().toISOString(),
        });
      } catch {
        // API might still need enabling; status endpoint will guide the user cleanly.
      }

      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><meta charset='utf-8'><body style='font-family:system-ui;background:#12161f;color:#eef2f7;display:grid;place-items:center;height:90vh'><div style='text-align:center'><h2>Canal de YouTube conectado en modo lectura</h2><p>Ya puedes cerrar esta pestaña y volver a EverLoop Studio.</p></div></body>");
      cancel();
    } catch {
      cancel();
    }
  });

  activeYtSignIn = { url: authUrl, cancel };
  return authUrl;
}

export function formatYouTubeMetricsMarkdown(
  channelTitle: string,
  videos: readonly YouTubeMetricRow[],
  nowMs = Date.now(),
): string | null {
  const mature = videos.filter((v) => {
    const t = Date.parse(v.publishedAt);
    return Number.isFinite(t) && t <= nowMs - OUT_FOR_MS;
  });
  if (!mature.length) return null;

  const cleanCell = (s: string) => s.replace(/[|\r\n]+/g, " ").trim();
  const num = (v: number | null) => (v === null ? "oculto" : String(v));
  const rows = mature
    .slice(0, MAX_VIDEOS)
    .map((v) => `| ${cleanCell(v.title)} | ${v.publishedAt.slice(0, 10)} | ${num(v.views)} | ${num(v.likes)} | ${num(v.comments)} |`);

  const today = new Date(nowMs).toISOString().slice(0, 10);
  return `# Rendimiento real de videos publicados en YouTube (${channelTitle})

Leído desde YouTube Data API (solo lectura, autorizado por el creador) el ${today}, únicamente para videos con al menos 2 días publicados. Mantén estas cifras solo como referencia interna dentro de este archivo (no las copies textualmente en otros documentos; EverLoop las renueva o limpia automáticamente antes de 28 días).

| Video publicado | Fecha | Vistas | Likes | Comentarios |
|---|---|---:|---:|---:|
${rows.join("\n")}

Nota editorial: pocos videos no constituyen ley estadística y los más antiguos llevan más tiempo acumulando vistas. Observa qué tienen en común los temas, títulos y aperturas con mejor respuesta real de la audiencia sin traicionar la voz ni la curiosidad genuina del creador.
`;
}

/** Writes `/state/metricas-youtube.md` into the topic's cloud memory when `learnFromViews` is enabled. */
export async function syncYouTubeMetricsToMemory(
  o: { client: Anthropic; paths: Paths },
  topic: string,
  fetcher: typeof fetch = fetch,
): Promise<{ synced: number }> {
  const st = readYtFile(o.paths);
  if (!st.refresh) throw new Error("Conecta primero tu canal de YouTube.");
  const info = await fetchYouTubeChannelAndMetrics(o.paths, fetcher);
  const nowIso = new Date().toISOString();
  const updated: YouTubeStateFile = {
    ...st,
    channelId: info.channelId,
    channelTitle: info.channelTitle,
    channelHandle: info.channelHandle ?? undefined,
    recentVideos: info.videos,
    lastSyncedAt: nowIso,
  };

  if (st.learnFromViews) {
    const topicState = readState(o.paths, topic);
    const md = formatYouTubeMetricsMarkdown(info.channelTitle, info.videos);
    if (md && topicState.memory_store_id) {
      const writtenTopics = { ...(updated.writtenTopics ?? {}), [topic]: nowIso };
      updated.writtenTopics = writtenTopics;
      writeYtFile(o.paths, updated);
      await new RemoteMemoryBackend(o.client, topicState.memory_store_id).write(YT_NUMBERS_MEMORY_PATH, md);
      return { synced: info.videos.length };
    }
  }

  writeYtFile(o.paths, updated);
  return { synced: info.videos.length };
}

/** Quietly refreshes YouTube numbers before a session starts if `learnFromViews` is enabled; never blocks session start on failure. */
export async function maybeGiveYouTubeNumbersBeforeStart(
  o: { client: Anthropic; paths: Paths },
  topic: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  await tidyYouTubeMetrics(o);
  const st = readYtFile(o.paths);
  if (!st.refresh || !st.learnFromViews) return;
  await syncYouTubeMetricsToMemory(o, topic, fetcher).catch(() => {});
}

async function eraseTopicMetrics(client: Anthropic, memoryStoreId: string): Promise<void> {
  try {
    await new RemoteMemoryBackend(client, memoryStoreId).erase(YT_NUMBERS_MEMORY_PATH);
  } catch {
    // Ignore if already absent or unreachable.
  }
}

/** Deletes `/state/metricas-youtube.md` when `learnFromViews` is turned off, disconnected, or older than 28 days. */
export async function tidyYouTubeMetrics(
  o: { client: Anthropic; paths: Paths },
  nowMs = Date.now(),
): Promise<void> {
  const st = readYtFile(o.paths);
  const written = st.writtenTopics ?? {};
  const entries = Object.entries(written);
  if (!entries.length) return;

  const allow = Boolean(st.refresh && st.learnFromViews);
  const remaining: Record<string, string> = {};
  let changed = false;

  for (const [topic, iso] of entries) {
    const age = nowMs - Date.parse(iso);
    if (allow && Number.isFinite(age) && age < KEEP_NUMBERS_MS) {
      remaining[topic] = iso;
      continue;
    }
    const topicState = readState(o.paths, topic);
    if (topicState.memory_store_id) {
      await eraseTopicMetrics(o.client, topicState.memory_store_id);
    }
    changed = true;
  }

  if (changed) {
    writeYtFile(o.paths, { ...st, writtenTopics: Object.keys(remaining).length ? remaining : undefined });
  }
}

export async function setYouTubeLearnFromViews(
  o: { client: Anthropic; paths: Paths },
  topic: string,
  enabled: boolean,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const st = readYtFile(o.paths);
  writeYtFile(o.paths, { ...st, learnFromViews: enabled });
  if (!enabled) {
    await tidyYouTubeMetrics(o);
    return;
  }
  if (st.refresh) {
    await syncYouTubeMetricsToMemory(o, topic, fetcher).catch(() => {});
  }
}

export async function disconnectYouTube(
  o: { client: Anthropic; paths: Paths },
  fetcher: typeof fetch = fetch,
): Promise<void> {
  activeYtSignIn?.cancel();
  activeYtSignIn = null;
  const st = readYtFile(o.paths);
  if (st.refresh) {
    await fetcher(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: st.refresh }),
    }).catch(() => {});
  }
  // Wipe metrics from all memory stores on disconnect
  for (const { state } of readAllStates(o.paths)) {
    if (state.memory_store_id) {
      await eraseTopicMetrics(o.client, state.memory_store_id);
    }
  }
  writeYtFile(o.paths, st.key ? { key: st.key, learnFromViews: false } : { learnFromViews: false });
}

export async function readYouTubeStatus(
  o: Office,
  fetcher: typeof fetch = fetch,
): Promise<YouTubeMetricsInfo> {
  const st = readYtFile(o.paths);
  const sharedClientId = siteOf() ? await detectSharedWebClientId(fetcher) : null;
  const key = effectiveKey(o.paths, st);
  const hasKey = Boolean(sharedClientId || key || st.sharedWebOAuth);

  if (!hasKey) {
    return {
      step: "key",
      connected: false,
      signingIn: false,
      oneClickAvailable: false,
      reusingGCalKey: false,
      project: null,
      apiEnableUrl: null,
      channelTitle: null,
      channelHandle: null,
      learnFromViews: false,
      lastSyncedAt: null,
      videos: [],
      problem: null,
    };
  }

  if (!st.refresh) {
    return {
      step: "sign-in",
      connected: false,
      signingIn: activeYtSignIn !== null,
      oneClickAvailable: Boolean(sharedClientId),
      reusingGCalKey: Boolean(!st.key && key),
      project: key?.project ?? null,
      apiEnableUrl: key?.project ? ytEnableUrl(key.project) : null,
      channelTitle: null,
      channelHandle: null,
      learnFromViews: Boolean(st.learnFromViews),
      lastSyncedAt: null,
      videos: [],
      problem: null,
    };
  }

  if (!st.channelId && !process.env.NODE_TEST_CONTEXT) {
    try {
      const info = await fetchYouTubeChannelAndMetrics(o.paths, fetcher);
      const nowIso = new Date().toISOString();
      writeYtFile(o.paths, {
        ...st,
        channelId: info.channelId,
        channelTitle: info.channelTitle,
        channelHandle: info.channelHandle ?? undefined,
        recentVideos: info.videos,
        lastSyncedAt: nowIso,
      });
      return {
        step: "ready",
        connected: true,
        signingIn: false,
        oneClickAvailable: Boolean(sharedClientId),
        reusingGCalKey: Boolean(!st.key && key),
        project: key?.project ?? null,
        apiEnableUrl: key?.project ? ytEnableUrl(key.project) : null,
        channelTitle: info.channelTitle,
        channelHandle: info.channelHandle,
        learnFromViews: Boolean(st.learnFromViews),
        lastSyncedAt: nowIso,
        videos: info.videos,
        problem: null,
      };
    } catch (e) {
      const isDisabled = (e as Error & { code?: string }).code === "API_DISABLED";
      return {
        step: isDisabled ? "api" : "ready",
        connected: !isDisabled,
        signingIn: false,
        oneClickAvailable: Boolean(sharedClientId),
        reusingGCalKey: Boolean(!st.key && key),
        project: key?.project ?? null,
        apiEnableUrl: key?.project ? ytEnableUrl(key.project) : "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
        channelTitle: st.channelTitle ?? null,
        channelHandle: st.channelHandle ?? null,
        learnFromViews: Boolean(st.learnFromViews),
        lastSyncedAt: st.lastSyncedAt ?? null,
        videos: st.recentVideos ?? [],
        problem: (e as Error).message,
      };
    }
  }

  return {
    step: "ready",
    connected: true,
    signingIn: false,
    oneClickAvailable: Boolean(sharedClientId),
    reusingGCalKey: Boolean(!st.key && key),
    project: key?.project ?? null,
    apiEnableUrl: key?.project ? ytEnableUrl(key.project) : null,
    channelTitle: st.channelTitle ?? "Canal conectado",
    channelHandle: st.channelHandle ?? null,
    learnFromViews: Boolean(st.learnFromViews),
    lastSyncedAt: st.lastSyncedAt ?? null,
    videos: st.recentVideos ?? [],
    problem: null,
  };
}

/**
 * Stateless Vercel OAuth helper for 1-click Google Sign-In (Google Calendar & YouTube Metrics).
 *
 * Keeps `GOOGLE_CLIENT_SECRET` exclusively on the server side in Vercel Environment
 * Variables, verifies `sec-fetch-site: same-origin` + matching host, exchanges the
 * authorization code or refresh token with Google, and stores zero user data.
 *
 * When `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are not configured in Vercel,
 * returns `{ configured: false, clientId: null }` so the UI seamlessly offers
 * manual OAuth JSON upload instead.
 */

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const MAX_BODY_CHARS = 8_000;

const ALLOWED_GRANTS: Record<string, readonly string[]> = {
  authorization_code: ["code", "code_verifier", "redirect_uri"],
  refresh_token: ["refresh_token"],
};

function jsonReply(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function normalizeHost(host: string | null | undefined): string {
  return (host ?? "").trim().toLowerCase().replace(/^www\./, "");
}

function resolveSharedKey(request: Request): { id: string; secret: string } | null {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!id || !secret) return null;

  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const reqHost = request.headers.get("host");
  if (prodHost && reqHost && normalizeHost(reqHost) !== normalizeHost(prodHost)) {
    // Allow explicit override via EVERLOOP_ALLOW_PREVIEW_OAUTH=1 if needed; otherwise restrict to production URL where redirect_uri is registered.
    if (process.env.EVERLOOP_ALLOW_PREVIEW_OAUTH !== "1") return null;
  }
  return { id, secret };
}

function isSameOriginBrowser(request: Request): boolean {
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export function GET(request: Request): Response {
  if (!isSameOriginBrowser(request)) {
    return jsonReply({ configured: false, clientId: null }, 403);
  }
  const key = resolveSharedKey(request);
  return jsonReply({
    configured: Boolean(key),
    clientId: key?.id ?? null,
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginBrowser(request)) {
    return jsonReply({ error: "only_same_origin" }, 403);
  }
  const key = resolveSharedKey(request);
  if (!key) {
    return jsonReply({ error: "not_configured" }, 404);
  }
  const raw = await request.text();
  if (!raw || raw.length > MAX_BODY_CHARS) {
    return jsonReply({ error: "invalid_request" }, 400);
  }
  const params = new URLSearchParams(raw);
  const grant = params.get("grant_type") ?? "";
  const requiredFields = Object.hasOwn(ALLOWED_GRANTS, grant) ? ALLOWED_GRANTS[grant]! : null;
  if (!requiredFields || requiredFields.some((field) => !params.get(field))) {
    return jsonReply({ error: "invalid_request" }, 400);
  }

  const body = new URLSearchParams({
    grant_type: grant,
    client_id: key.id,
    client_secret: key.secret,
    ...Object.fromEntries(requiredFields.map((field) => [field, params.get(field)!])),
  });

  try {
    const upstream = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    const data = await upstream.json();
    return jsonReply(data, upstream.status);
  } catch {
    return jsonReply({ error: "google_unreachable" }, 502);
  }
}

/**
 * Stateless zero-knowledge relay for QR Login and Master Password recovery on Vercel.
 *
 * Security & privacy invariants:
 * 1. `EVERLOOP_RELAY_GITHUB_TOKEN` stays strictly server-side on Vercel and is
 *    NEVER sent to any client.
 * 2. Hardcoded strict path isolation: this endpoint can ONLY access two paths in
 *    the private repository (`EVERLOOP_RELAY_REPO`, default `ZorakD/ever-loop-results`):
 *      a) `mobile/qr-auth/<32-hex-chars>.json` — ephemeral 120-second ECDH-P256 +
 *         AES-256-GCM ciphertext uploaded by the owner's EverLoop Android app.
 *         Automatically DELETED from GitHub immediately upon read (one-time use).
 *      b) `mobile/master-vault.enc.json` — PBKDF2 (600,000 iter) + AES-256-GCM
 *         ciphertext encrypted with the owner's Master Password.
 * 3. Neither path ever contains plaintext keys, ideas, channels, rules, or Biblias.
 */

const CHALLENGE_ID_RE = /^[0-9a-f]{32}$/;
const MAX_CHALLENGE_AGE_MS = 120_000;

function reply(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function isSameOriginBrowser(request: Request): boolean {
  return request.headers.get("sec-fetch-site") === "same-origin";
}

function relayConfig(): { repo: string; branch: string; token: string } | null {
  const token = process.env.EVERLOOP_RELAY_GITHUB_TOKEN?.trim();
  const repo = (process.env.EVERLOOP_RELAY_REPO?.trim() || "ZorakD/ever-loop-results");
  const branch = (process.env.EVERLOOP_RELAY_BRANCH?.trim() || "main");
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return { repo, branch, token };
}

export async function GET(request: Request): Promise<Response> {
  if (!isSameOriginBrowser(request)) {
    return reply({ error: "only_same_origin" }, 403);
  }
  const cfg = relayConfig();
  const url = new URL(request.url);

  if (url.searchParams.get("status") === "1") {
    return reply({ configured: Boolean(cfg) });
  }

  if (!cfg) {
    return reply({ configured: false, error: "relay_not_configured" }, 404);
  }

  const ghHeaders = {
    authorization: `Bearer ${cfg.token}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-qr-relay",
  };

  // Mode 1: Fetch zero-knowledge Master Password ciphertext (`mobile/master-vault.enc.json`)
  if (url.searchParams.get("vault") === "1") {
    const vaultUrl = `https://api.github.com/repos/${cfg.repo}/contents/mobile/master-vault.enc.json?ref=${encodeURIComponent(cfg.branch)}`;
    try {
      const res = await fetch(vaultUrl, { headers: ghHeaders, signal: AbortSignal.timeout(12_000) });
      if (res.status === 404) return reply({ exists: false, envelope: null });
      if (!res.ok) return reply({ error: "upstream_error" }, 502);
      const file = (await res.json()) as { content?: string };
      const raw = Buffer.from((file.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
      const parsed = JSON.parse(raw) as { v?: unknown; iter?: unknown; salt?: unknown; iv?: unknown; ct?: unknown; updatedAt?: unknown };
      if (parsed.v !== 1 || typeof parsed.salt !== "string" || typeof parsed.iv !== "string" || typeof parsed.ct !== "string") {
        return reply({ exists: false, envelope: null });
      }
      return reply({
        exists: true,
        envelope: {
          v: 1,
          iter: typeof parsed.iter === "number" ? parsed.iter : 600_000,
          salt: parsed.salt,
          iv: parsed.iv,
          ct: parsed.ct,
          updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        },
      });
    } catch {
      return reply({ error: "unreachable" }, 502);
    }
  }

  // Mode 2: Poll one-time ECDH QR login challenge (`mobile/qr-auth/<32-hex>.json`)
  const id = (url.searchParams.get("id") ?? "").trim().toLowerCase();
  if (!CHALLENGE_ID_RE.test(id)) {
    return reply({ error: "invalid_challenge_id" }, 400);
  }

  const fileUrl = `https://api.github.com/repos/${cfg.repo}/contents/mobile/qr-auth/${id}.json`;
  try {
    const res = await fetch(`${fileUrl}?ref=${encodeURIComponent(cfg.branch)}`, {
      headers: ghHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) {
      return reply({ pending: true });
    }
    if (!res.ok) {
      return reply({ error: "upstream_error" }, 502);
    }
    const file = (await res.json()) as { sha?: string; content?: string };
    const raw = Buffer.from((file.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");

    // Immediately destroy the one-time handshake file on GitHub regardless of age.
    if (file.sha) {
      await fetch(fileUrl, {
        method: "DELETE",
        headers: { ...ghHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          message: "Consume one-time QR login handshake",
          branch: cfg.branch,
          sha: file.sha,
        }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    }

    const parsed = JSON.parse(raw) as { v?: unknown; at?: unknown; epk?: unknown; iv?: unknown; ct?: unknown };
    if (
      parsed.v !== 1 ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > MAX_CHALLENGE_AGE_MS ||
      typeof parsed.epk !== "string" ||
      typeof parsed.iv !== "string" ||
      typeof parsed.ct !== "string"
    ) {
      return reply({ expired: true }, 410);
    }

    return reply({
      pending: false,
      envelope: {
        v: 1,
        epk: parsed.epk,
        iv: parsed.iv,
        ct: parsed.ct,
      },
    });
  } catch {
    return reply({ error: "unreachable" }, 502);
  }
}

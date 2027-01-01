import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { normalizeGmailAppPassword, sendGmailOtpEmail, verifyGmailAppPassword } from "../src/smtp.ts";

/**
 * Stateless Email OTP Recovery & Verification for EverLoop Studio on Vercel.
 *
 * Security invariants:
 * 1. Locked strictly to `EVERLOOP_OWNER_EMAIL` (default `pjddll@gmail.com`).
 *    Callers can NEVER specify an arbitrary recipient email address.
 * 2. Encrypted recovery payload (`mobile/email-recovery.enc.json` in
 *    `ZorakD/ever-loop-results`) is sealed with `AES-256-GCM` using
 *    `EVERLOOP_SERVER_SEAL_KEY`, which lives ONLY in Vercel's sensitive
 *    server-side environment variables (never in GitHub).
 * 3. Active 6-digit OTP challenges (`mobile/email-otp-state.json`) store ONLY
 *    `HMAC-SHA256(sealKey, nonce:code)` — never the plaintext code — with a
 *    45-second resend cooldown, 5-minute TTL, 5-attempt limit, 15-minute
 *    brute-force lockout, and immediate deletion upon valid verification.
 */

const EMAIL_VAULT_PATH = "mobile/email-recovery.enc.json";
const EMAIL_OTP_STATE_PATH = "mobile/email-otp-state.json";
const OTP_TTL_MS = 5 * 60_000;
const OTP_COOLDOWN_MS = 45_000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60_000;

interface SealedEnvelope {
  v: 1;
  iv: string;
  ct: string;
  updatedAt: string;
}

interface RecoveryPayload {
  ownerEmail: string;
  gmailAppPassword: string;
  bundle: {
    anthropicKey: string;
    githubToken: string;
    geminiKey?: string;
  };
}

interface OtpStateFile {
  v: 1;
  nonce: string;
  codeHmac: string;
  sentAt: number;
  expiresAt: number;
  attempts: number;
  lockedUntil: number;
}

function reply(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function isSameOriginBrowser(request: Request): boolean {
  const sfs = request.headers.get("sec-fetch-site");
  if (sfs === "same-origin") return true;
  const origin = request.headers.get("origin");
  return Boolean(origin && origin === new URL(request.url).origin);
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

function serverConfig(): {
  repo: string;
  branch: string;
  ghToken: string;
  sealKey: Buffer;
  ownerEmail: string;
} | null {
  const ghToken = process.env.EVERLOOP_RELAY_GITHUB_TOKEN?.trim();
  const repo = process.env.EVERLOOP_RELAY_REPO?.trim() || "ZorakD/ever-loop-results";
  const branch = process.env.EVERLOOP_RELAY_BRANCH?.trim() || "main";
  const rawSeal = process.env.EVERLOOP_SERVER_SEAL_KEY?.trim();
  const ownerEmail = (process.env.EVERLOOP_OWNER_EMAIL?.trim() || "pjddll@gmail.com").toLowerCase();
  if (!ghToken || !rawSeal || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  const sealKey = Buffer.from(rawSeal, "base64url");
  if (sealKey.length !== 32) return null;
  return { repo, branch, ghToken, sealKey, ownerEmail };
}

function sealPayload(payload: RecoveryPayload, sealKey: Buffer): SealedEnvelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey, iv);
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    iv: iv.toString("base64url"),
    ct: encrypted.toString("base64url"),
    updatedAt: new Date().toISOString(),
  };
}

function unsealPayload(env: SealedEnvelope, sealKey: Buffer): RecoveryPayload {
  const iv = Buffer.from(env.iv, "base64url");
  const raw = Buffer.from(env.ct, "base64url");
  if (raw.length < 17) throw new Error("Respaldo de correo inválido.");
  const ct = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", sealKey, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(plain.toString("utf8")) as RecoveryPayload;
}

function computeOtpHmac(sealKey: Buffer, nonce: string, code: string): string {
  return createHmac("sha256", sealKey).update(`everloop-email-otp:${nonce}:${code}`).digest("hex");
}

async function ghGetJson<T>(
  cfg: { repo: string; branch: string; ghToken: string },
  path: string,
): Promise<{ sha: string; data: T } | null> {
  const url = `https://api.github.com/repos/${cfg.repo}/contents/${path}?ref=${encodeURIComponent(cfg.branch)}`;
  const res = await fetch(url, {
    headers: {
      authorization: `Bearer ${cfg.ghToken}`,
      accept: "application/vnd.github+json",
      "user-agent": "everloop-email-auth",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}.`);
  const file = (await res.json()) as { sha?: string; content?: string };
  const decoded = Buffer.from((file.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
  return { sha: file.sha ?? "", data: JSON.parse(decoded) as T };
}

async function ghPutJson(
  cfg: { repo: string; branch: string; ghToken: string },
  path: string,
  value: unknown,
  message: string,
  sha?: string,
): Promise<void> {
  const url = `https://api.github.com/repos/${cfg.repo}/contents/${path}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${cfg.ghToken}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "everloop-email-auth",
    },
    body: JSON.stringify({
      message,
      branch: cfg.branch,
      ...(sha ? { sha } : {}),
      content: Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8").toString("base64"),
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status} al guardar estado.`);
}

async function ghDeleteFile(
  cfg: { repo: string; branch: string; ghToken: string },
  path: string,
  sha: string,
  message: string,
): Promise<void> {
  if (!sha) return;
  const url = `https://api.github.com/repos/${cfg.repo}/contents/${path}`;
  await fetch(url, {
    method: "DELETE",
    headers: {
      authorization: `Bearer ${cfg.ghToken}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "everloop-email-auth",
    },
    body: JSON.stringify({ message, branch: cfg.branch, sha }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
}

export async function GET(request: Request): Promise<Response> {
  if (!isSameOriginBrowser(request)) {
    return reply({ error: "only_same_origin" }, 403);
  }
  const cfg = serverConfig();
  if (!cfg) {
    return reply({ configured: false, maskedEmail: null, updatedAt: null });
  }
  try {
    const found = await ghGetJson<SealedEnvelope>(cfg, EMAIL_VAULT_PATH);
    return reply({
      configured: Boolean(found?.data?.v === 1 && found.data.ct),
      maskedEmail: maskEmail(cfg.ownerEmail),
      updatedAt: found?.data?.updatedAt ?? null,
    });
  } catch {
    return reply({ configured: false, maskedEmail: maskEmail(cfg.ownerEmail), updatedAt: null });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginBrowser(request)) {
    return reply({ error: "Solo la propia aplicación puede usar esta ruta." }, 403);
  }
  const cfg = serverConfig();
  if (!cfg) {
    return reply({ error: "Falta configurar el sello del servidor en Vercel." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply({ error: "Solicitud inválida." }, 400);
  }

  const step = String(body.step ?? "");

  // 1. Setup / Update from an authenticated EverLoop Studio session
  if (step === "setup") {
    const rawPass = String(body.appPassword ?? "");
    const bundle = body.bundle as { anthropicKey?: string; githubToken?: string; geminiKey?: string } | undefined;
    const anthropicKey = String(bundle?.anthropicKey ?? "").trim();
    const githubToken = String(bundle?.githubToken ?? "").trim();
    const geminiKey = String(bundle?.geminiKey ?? "").trim();

    if (!anthropicKey || !githubToken) {
      return reply({ error: "Faltan tus llaves activas para crear el respaldo de correo." }, 400);
    }

    // Prove the caller genuinely holds write access to the private vault repository
    const repoCheck = await fetch(`https://api.github.com/repos/${cfg.repo}`, {
      headers: {
        authorization: `Bearer ${githubToken}`,
        accept: "application/vnd.github+json",
        "user-agent": "everloop-email-auth",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!repoCheck.ok) {
      return reply({ error: "Tu token de GitHub no tiene acceso al repositorio privado." }, 403);
    }
    const repoInfo = (await repoCheck.json()) as { permissions?: { push?: boolean } };
    if (repoInfo.permissions && repoInfo.permissions.push === false) {
      return reply({ error: "El token de GitHub necesita permiso de escritura en el repositorio privado." }, 403);
    }

    try {
      const cleanAppPassword = normalizeGmailAppPassword(rawPass);
      await verifyGmailAppPassword(cfg.ownerEmail, cleanAppPassword);

      const sealed = sealPayload(
        {
          ownerEmail: cfg.ownerEmail,
          gmailAppPassword: cleanAppPassword,
          bundle: {
            anthropicKey,
            githubToken,
            ...(geminiKey ? { geminiKey } : {}),
          },
        },
        cfg.sealKey,
      );

      const existing = await ghGetJson<SealedEnvelope>(cfg, EMAIL_VAULT_PATH);
      await ghPutJson(
        cfg,
        EMAIL_VAULT_PATH,
        sealed,
        "Update AES-256-GCM sealed email OTP recovery vault",
        existing?.sha,
      );
      return reply({ ok: true, updatedAt: sealed.updatedAt, maskedEmail: maskEmail(cfg.ownerEmail) });
    } catch (err) {
      return reply({ error: (err as Error).message }, 400);
    }
  }

  // 2. Dispatch 6-digit code exclusively to `cfg.ownerEmail` (`pjddll@gmail.com`)
  if (step === "send") {
    try {
      const vaultFile = await ghGetJson<SealedEnvelope>(cfg, EMAIL_VAULT_PATH);
      if (!vaultFile?.data?.ct) {
        return reply(
          { error: "Aún no has activado el rescate por correo en Equipo y ajustes › Llaves y tokens." },
          404,
        );
      }
      const payload = unsealPayload(vaultFile.data, cfg.sealKey);
      if (payload.ownerEmail.toLowerCase() !== cfg.ownerEmail) {
        return reply({ error: "El correo del respaldo no coincide con el correo autorizado." }, 403);
      }

      const now = Date.now();
      const otpFile = await ghGetJson<OtpStateFile>(cfg, EMAIL_OTP_STATE_PATH);
      if (otpFile?.data) {
        if (otpFile.data.lockedUntil > now) {
          const mins = Math.max(1, Math.ceil((otpFile.data.lockedUntil - now) / 60_000));
          return reply({ error: `Acceso temporalmente bloqueado por seguridad. Intenta de nuevo en ${mins} min.` }, 429);
        }
        if (now - otpFile.data.sentAt < OTP_COOLDOWN_MS) {
          const secs = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (now - otpFile.data.sentAt)) / 1000));
          return reply({ error: `Ya enviamos un código. Espera ${secs} s para solicitar otro.` }, 429);
        }
      }

      const code = String(randomInt(100_000, 1_000_000));
      const nonce = randomBytes(16).toString("hex");
      const nextState: OtpStateFile = {
        v: 1,
        nonce,
        codeHmac: computeOtpHmac(cfg.sealKey, nonce, code),
        sentAt: now,
        expiresAt: now + OTP_TTL_MS,
        attempts: 0,
        lockedUntil: 0,
      };

      await ghPutJson(
        cfg,
        EMAIL_OTP_STATE_PATH,
        nextState,
        "Issue one-time HMAC email verification challenge",
        otpFile?.sha,
      );

      await sendGmailOtpEmail({
        ownerEmail: cfg.ownerEmail,
        appPassword: payload.gmailAppPassword,
        code,
        hostLabel: new URL(request.url).host,
      });

      return reply({
        sent: true,
        maskedEmail: maskEmail(cfg.ownerEmail),
        expiresInSec: Math.round(OTP_TTL_MS / 1000),
        cooldownSec: Math.round(OTP_COOLDOWN_MS / 1000),
      });
    } catch (err) {
      return reply({ error: (err as Error).message }, 500);
    }
  }

  // 3. Verify 6-digit code and release unlocked key bundle over HTTPS
  if (step === "verify") {
    const cleanCode = String(body.code ?? "").replace(/\s+/g, "").trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return reply({ error: "Escribe los 6 números del código que llegó a tu correo." }, 400);
    }

    try {
      const now = Date.now();
      const otpFile = await ghGetJson<OtpStateFile>(cfg, EMAIL_OTP_STATE_PATH);
      if (!otpFile?.data) {
        return reply({ error: "No hay ningún código activo. Solicita uno nuevo." }, 400);
      }
      const st = otpFile.data;
      if (st.lockedUntil > now) {
        const mins = Math.max(1, Math.ceil((st.lockedUntil - now) / 60_000));
        return reply({ error: `Demasiados intentos fallidos. Espera ${mins} min.` }, 429);
      }
      if (now > st.expiresAt) {
        await ghDeleteFile(cfg, EMAIL_OTP_STATE_PATH, otpFile.sha, "Clean expired email OTP state");
        return reply({ error: "Ese código ya venció (duran 5 minutos). Solicita uno nuevo." }, 410);
      }

      const expectedBuf = Buffer.from(st.codeHmac, "hex");
      const actualBuf = Buffer.from(computeOtpHmac(cfg.sealKey, st.nonce, cleanCode), "hex");
      const matches = expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);

      if (!matches) {
        const attempts = (st.attempts || 0) + 1;
        const lockedUntil = attempts >= OTP_MAX_ATTEMPTS ? now + OTP_LOCKOUT_MS : 0;
        await ghPutJson(
          cfg,
          EMAIL_OTP_STATE_PATH,
          { ...st, attempts, lockedUntil },
          "Record failed email OTP attempt",
          otpFile.sha,
        );
        if (lockedUntil > 0) {
          return reply({ error: "Superaste los 5 intentos permitidos. Bloqueado por 15 minutos." }, 429);
        }
        const left = OTP_MAX_ATTEMPTS - attempts;
        return reply({ error: `Código incorrecto. Te queda${left === 1 ? "" : "n"} ${left} intento${left === 1 ? "" : "s"}.` }, 401);
      }

      // Consume and delete OTP challenge immediately so it can never be reused
      await ghDeleteFile(cfg, EMAIL_OTP_STATE_PATH, otpFile.sha, "Consume verified one-time email OTP");

      const vaultFile = await ghGetJson<SealedEnvelope>(cfg, EMAIL_VAULT_PATH);
      if (!vaultFile?.data?.ct) {
        return reply({ error: "No se encontró el respaldo cifrado." }, 404);
      }
      const payload = unsealPayload(vaultFile.data, cfg.sealKey);
      return reply({ ok: true, bundle: payload.bundle });
    } catch (err) {
      return reply({ error: (err as Error).message }, 500);
    }
  }

  return reply({ error: "Acción desconocida." }, 400);
}

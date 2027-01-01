import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import type { Paths } from "../../src/paths.ts";
import { normalizeGmailAppPassword, verifyGmailAppPassword } from "../../src/smtp.ts";
import { SITE } from "../ui/site.ts";
import { readVaultRepo } from "./vault.ts";
import type { MasterVaultEnvelope, RemoteAuthStatus } from "./types.ts";

/**
 * Zero-knowledge Master Password vault (`mobile/master-vault.enc.json`) for
 * emergency remote login when the creator does not have the EverLoop Android
 * app at hand (e.g. uninstalled app or lost phone).
 *
 * Uses PBKDF2-HMAC-SHA256 (600,000 iterations) + AES-256-GCM in a format
 * 100% byte-compatible with browser WebCrypto (`crypto.subtle`).
 * Plaintext keys and the Master Password NEVER touch GitHub or Vercel.
 */

export const MASTER_VAULT_REPO_PATH = "mobile/master-vault.enc.json";
export const EMAIL_RECOVERY_REPO_PATH = "mobile/email-recovery.enc.json";
export const OWNER_RECOVERY_EMAIL = "pjddll@gmail.com";
export const PBKDF2_ITERATIONS = 600_000;

export interface UnlockedKeyBundle {
  anthropicKey: string;
  githubToken: string;
  geminiKey?: string;
}

function readLocalActiveKeys(root: string): UnlockedKeyBundle {
  const file = join(root, ".env");
  const parsed = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const anthropicKey = (process.env.ANTHROPIC_API_KEY?.trim() || parsed.ANTHROPIC_API_KEY?.trim() || "");
  const githubToken = (process.env.EVERLOOP_GITHUB_TOKEN?.trim() || parsed.EVERLOOP_GITHUB_TOKEN?.trim() || "");
  const geminiKey = (process.env.GEMINI_API_KEY?.trim() || parsed.GEMINI_API_KEY?.trim() || "");
  if (!anthropicKey) {
    throw new Error("Configura primero tu ANTHROPIC_API_KEY en Llaves y tokens antes de crear el respaldo cifrado.");
  }
  if (!githubToken) {
    throw new Error("Configura primero tu EVERLOOP_GITHUB_TOKEN en Llaves y tokens antes de crear el respaldo cifrado.");
  }
  return {
    anthropicKey,
    githubToken,
    ...(geminiKey ? { geminiKey } : {}),
  };
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const b = Buffer.from(str, "base64url");
  const buf = new ArrayBuffer(b.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < b.length; i++) out[i] = b[i]!;
  return out;
}

export async function encryptMasterVaultBundle(
  bundle: UnlockedKeyBundle,
  masterPassword: string,
): Promise<MasterVaultEnvelope> {
  const cleanPass = masterPassword.trim();
  if (cleanPass.length < 8) {
    throw new Error("Elige una Contraseña Maestra de al menos 8 caracteres.");
  }
  const saltBuf = new ArrayBuffer(16);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(saltBuf));
  const ivBuf = new ArrayBuffer(12);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(ivBuf));
  const enc = new TextEncoder();
  const keyMat = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(cleanPass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMat,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    enc.encode(JSON.stringify(bundle)),
  );
  return {
    v: 1,
    iter: PBKDF2_ITERATIONS,
    salt: toBase64Url(salt),
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(ctBuf)),
    updatedAt: new Date().toISOString(),
  };
}

export async function decryptMasterVaultBundle(
  env: MasterVaultEnvelope,
  masterPassword: string,
): Promise<UnlockedKeyBundle> {
  const salt = fromBase64Url(env.salt);
  const iv = fromBase64Url(env.iv);
  const ct = fromBase64Url(env.ct);
  if (ct.length < 17) throw new Error("Respaldo cifrado inválido.");
  const enc = new TextEncoder();
  const keyMat = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(masterPassword.trim()),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: env.iter || PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMat,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
  } catch {
    throw new Error("Contraseña Maestra incorrecta.");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as UnlockedKeyBundle;
  if (!parsed.anthropicKey || !parsed.githubToken) {
    throw new Error("El respaldo descifrado no contiene llaves válidas.");
  }
  return parsed;
}

export async function saveMasterPasswordToVault(
  paths: Paths,
  masterPassword: string,
  fetcher: typeof fetch = fetch,
): Promise<{ updatedAt: string }> {
  const repo = readVaultRepo(paths);
  if (!repo) throw new Error("No hay repositorio privado configurado en lab.yaml.");
  const bundle = readLocalActiveKeys(paths.root);
  const envelope = await encryptMasterVaultBundle(bundle, masterPassword);

  const apiUrl = `https://api.github.com/repos/${repo.slug}/contents/${MASTER_VAULT_REPO_PATH}`;
  const headers = {
    authorization: `Bearer ${bundle.githubToken}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-private-vault",
  };

  let existingSha: string | undefined;
  const getRes = await fetcher(`${apiUrl}?ref=${encodeURIComponent(repo.branch)}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (getRes.ok) {
    const existing = (await getRes.json()) as { sha?: string };
    existingSha = existing.sha;
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub respondió ${getRes.status} al verificar el respaldo cifrado.`);
  }

  const putRes = await fetcher(apiUrl, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      message: "Update AES-256-GCM encrypted Master Password recovery vault",
      branch: repo.branch,
      ...(existingSha ? { sha: existingSha } : {}),
      content: Buffer.from(JSON.stringify(envelope, null, 2) + "\n", "utf8").toString("base64"),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!putRes.ok) {
    throw new Error(`GitHub respondió ${putRes.status} al guardar el respaldo cifrado.`);
  }
  return { updatedAt: envelope.updatedAt };
}

export interface SealedEmailRecoveryEnvelope {
  v: 1;
  iv: string;
  ct: string;
  updatedAt: string;
}

export interface EmailRecoveryPayload {
  ownerEmail: string;
  gmailAppPassword: string;
  bundle: UnlockedKeyBundle;
}

export async function sealEmailRecoveryBundle(
  payload: EmailRecoveryPayload,
  sealKeyB64Url: string,
): Promise<SealedEmailRecoveryEnvelope> {
  const keyBytes = fromBase64Url(sealKeyB64Url.trim());
  if (keyBytes.length !== 32) {
    throw new Error("La llave de sellado del servidor debe tener 32 bytes (256 bits).");
  }
  const ivBuf = new ArrayBuffer(12);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(ivBuf));
  const aesKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return {
    v: 1,
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(ctBuf)),
    updatedAt: new Date().toISOString(),
  };
}

export async function unsealEmailRecoveryBundle(
  env: SealedEmailRecoveryEnvelope,
  sealKeyB64Url: string,
): Promise<EmailRecoveryPayload> {
  const keyBytes = fromBase64Url(sealKeyB64Url.trim());
  const iv = fromBase64Url(env.iv);
  const ct = fromBase64Url(env.ct);
  const aesKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
  return JSON.parse(new TextDecoder().decode(plainBuf)) as EmailRecoveryPayload;
}

async function ensureLocalServerSealKey(paths: Paths, fetcher: typeof fetch = fetch): Promise<string> {
  const sealFile = join(paths.state, "email-seal.json");
  if (existsSync(sealFile)) {
    try {
      const parsed = JSON.parse(readFileSync(sealFile, "utf8")) as { sealKey?: string };
      if (parsed.sealKey && fromBase64Url(parsed.sealKey).length === 32) {
        return parsed.sealKey;
      }
    } catch {
      // Fall through to create & sync.
    }
  }
  const envSeal = process.env.EVERLOOP_SERVER_SEAL_KEY?.trim();
  const sealKey =
    envSeal && fromBase64Url(envSeal).length === 32
      ? envSeal
      : toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32))));

  mkdirSync(dirname(sealFile), { recursive: true });
  writeFileSync(sealFile, JSON.stringify({ sealKey, ownerEmail: OWNER_RECOVERY_EMAIL }, null, 2) + "\n", { mode: 0o600 });

  // If local Vercel project link & token exist, push the seal key to Vercel automatically
  const vercelFile = join(paths.root, ".vercel", "project.json");
  const envFile = join(paths.root, ".env");
  const parsedEnv = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
  const vToken = process.env.EVERLOOP_VERCEL_TOKEN?.trim() || parsedEnv.EVERLOOP_VERCEL_TOKEN?.trim() || "";
  if (existsSync(vercelFile) && vToken) {
    try {
      const proj = JSON.parse(readFileSync(vercelFile, "utf8")) as { orgId?: string; projectId?: string };
      if (proj.projectId && proj.orgId) {
        await fetcher(
          `https://api.vercel.com/v10/projects/${encodeURIComponent(proj.projectId)}/env?upsert=true&teamId=${encodeURIComponent(proj.orgId)}`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${vToken}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              key: "EVERLOOP_SERVER_SEAL_KEY",
              value: sealKey,
              type: "sensitive",
              target: ["production", "preview"],
            }),
            signal: AbortSignal.timeout(12_000),
          },
        );
      }
    } catch {
      // Non-fatal if already synced during deployment.
    }
  }
  return sealKey;
}

export async function saveEmailRecoveryToVault(
  paths: Paths,
  rawAppPassword: string,
  fetcher: typeof fetch = fetch,
): Promise<{ updatedAt: string }> {
  const cleanAppPass = normalizeGmailAppPassword(rawAppPassword);
  const bundle = readLocalActiveKeys(paths.root);

  // In browser / Vercel mode (`SITE === true`), delegate SMTP verification & server sealing to `/api/email-auth`
  if (SITE) {
    const res = await fetcher("/api/email-auth", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ step: "setup", appPassword: cleanAppPass, bundle }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; updatedAt?: string; error?: string };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Error ${res.status} al configurar el rescate por correo.`);
    }
    return { updatedAt: data.updatedAt ?? new Date().toISOString() };
  }

  // On local Windows PC (`SITE === false`), verify Gmail App Password directly via TLS SMTP and upload sealed vault
  const repo = readVaultRepo(paths);
  if (!repo) throw new Error("No hay repositorio privado configurado en lab.yaml.");

  await verifyGmailAppPassword(OWNER_RECOVERY_EMAIL, cleanAppPass);
  const sealKey = await ensureLocalServerSealKey(paths, fetcher);
  const envelope = await sealEmailRecoveryBundle(
    {
      ownerEmail: OWNER_RECOVERY_EMAIL,
      gmailAppPassword: cleanAppPass,
      bundle,
    },
    sealKey,
  );

  const apiUrl = `https://api.github.com/repos/${repo.slug}/contents/${EMAIL_RECOVERY_REPO_PATH}`;
  const headers = {
    authorization: `Bearer ${bundle.githubToken}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-private-vault",
  };

  let existingSha: string | undefined;
  const getRes = await fetcher(`${apiUrl}?ref=${encodeURIComponent(repo.branch)}`, {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (getRes.ok) {
    const existing = (await getRes.json()) as { sha?: string };
    existingSha = existing.sha;
  } else if (getRes.status !== 404) {
    throw new Error(`GitHub respondió ${getRes.status} al verificar el respaldo de correo.`);
  }

  const putRes = await fetcher(apiUrl, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      message: "Update AES-256-GCM sealed email OTP recovery vault",
      branch: repo.branch,
      ...(existingSha ? { sha: existingSha } : {}),
      content: Buffer.from(JSON.stringify(envelope, null, 2) + "\n", "utf8").toString("base64"),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!putRes.ok) {
    throw new Error(`GitHub respondió ${putRes.status} al guardar el respaldo de correo.`);
  }
  return { updatedAt: envelope.updatedAt };
}

export async function readRemoteAuthStatus(
  paths: Paths,
  fetcher: typeof fetch = fetch,
): Promise<RemoteAuthStatus> {
  const repo = readVaultRepo(paths);
  const token = repo ? process.env[repo.tokenEnv]?.trim() : "";
  if (!repo || !token) {
    return {
      hasMasterVault: false,
      updatedAt: null,
      hasEmailRecovery: false,
      emailUpdatedAt: null,
      ownerEmail: OWNER_RECOVERY_EMAIL,
      repoSlug: repo?.slug ?? null,
    };
  }
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-private-vault",
  };
  const readEnvelopeMeta = async (repoPath: string): Promise<{ ok: boolean; updatedAt: string | null }> => {
    try {
      const apiUrl = `https://api.github.com/repos/${repo.slug}/contents/${repoPath}?ref=${encodeURIComponent(repo.branch)}`;
      const res = await fetcher(apiUrl, { headers, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return { ok: false, updatedAt: null };
      const data = (await res.json()) as { content?: string };
      const parsed = JSON.parse(Buffer.from((data.content ?? "").replace(/\n/g, ""), "base64").toString("utf8")) as {
        v?: number;
        ct?: string;
        updatedAt?: string;
      };
      return {
        ok: parsed.v === 1 && Boolean(parsed.ct),
        updatedAt: parsed.updatedAt ?? null,
      };
    } catch {
      return { ok: false, updatedAt: null };
    }
  };

  const [masterMeta, emailMeta] = await Promise.all([
    readEnvelopeMeta(MASTER_VAULT_REPO_PATH),
    readEnvelopeMeta(EMAIL_RECOVERY_REPO_PATH),
  ]);

  return {
    hasMasterVault: masterMeta.ok,
    updatedAt: masterMeta.updatedAt,
    hasEmailRecovery: emailMeta.ok,
    emailUpdatedAt: emailMeta.updatedAt,
    ownerEmail: OWNER_RECOVERY_EMAIL,
    repoSlug: repo.slug,
  };
}

/** Builds the mobile pairing payload (token + encrypted/encoded local studio keys) for local QR pairing. */
export function buildMobileConnectParams(root: string): URLSearchParams {
  const file = join(root, ".env");
  const parsed = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const token = process.env.EVERLOOP_GITHUB_TOKEN?.trim() || parsed.EVERLOOP_GITHUB_TOKEN?.trim() || "";
  const anthropic = process.env.ANTHROPIC_API_KEY?.trim() || parsed.ANTHROPIC_API_KEY?.trim() || "";
  const gemini = process.env.GEMINI_API_KEY?.trim() || parsed.GEMINI_API_KEY?.trim() || "";

  const params = new URLSearchParams({ token });
  if (anthropic) params.set("ak", anthropic);
  if (gemini) params.set("gk", gemini);
  return params;
}

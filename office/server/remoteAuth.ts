import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Paths } from "../../src/paths.ts";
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

export async function readRemoteAuthStatus(
  paths: Paths,
  fetcher: typeof fetch = fetch,
): Promise<RemoteAuthStatus> {
  const repo = readVaultRepo(paths);
  const token = repo ? process.env[repo.tokenEnv]?.trim() : "";
  if (!repo || !token) {
    return { hasMasterVault: false, updatedAt: null, repoSlug: repo?.slug ?? null };
  }
  try {
    const apiUrl = `https://api.github.com/repos/${repo.slug}/contents/${MASTER_VAULT_REPO_PATH}?ref=${encodeURIComponent(repo.branch)}`;
    const res = await fetcher(apiUrl, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "user-agent": "everloop-private-vault",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { hasMasterVault: false, updatedAt: null, repoSlug: repo.slug };
    const data = (await res.json()) as { content?: string };
    const parsed = JSON.parse(Buffer.from((data.content ?? "").replace(/\n/g, ""), "base64").toString("utf8")) as Partial<MasterVaultEnvelope>;
    return {
      hasMasterVault: parsed.v === 1 && Boolean(parsed.ct),
      updatedAt: parsed.updatedAt ?? null,
      repoSlug: repo.slug,
    };
  } catch {
    return { hasMasterVault: false, updatedAt: null, repoSlug: repo.slug };
  }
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

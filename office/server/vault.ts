import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parse as parseYaml } from "yaml";
import { listBuilds, listTopics, readLab } from "../../src/config/load.ts";
import type { Paths } from "../../src/paths.ts";
import { activeTopic, setActiveTopic } from "../../src/topics.ts";
import type { VaultStatus } from "./types.ts";

/**
 * Private Studio Cloud Vault: backs up and restores git-ignored editorial files
 * (`topics/**`, `rules/*.md`, `BIBLIA-CONCEPTUAL.md`, and non-secret `.everloop`
 * resource state) under `private-studio-backup/` inside the owner's PRIVATE
 * `results_repository` configured in `lab.yaml`.
 *
 * Security invariants:
 * - Never reads, backs up, or overwrites `.env` or temporary QR HTML files.
 * - Verifies via GitHub API that the target repository has `private === true`
 *   before uploading or restoring any studio data.
 * - Enforces a strict relative-path allowlist (`isSafeVaultRelPath`) to block
 *   path traversal or unexpected file writes.
 */

export const VAULT_PREFIX = "private-studio-backup/";

export interface VaultRepoConfig {
  url: string;
  slug: string;
  branch: string;
  tokenEnv: string;
}

export function readVaultRepo(paths: Paths): VaultRepoConfig | null {
  const raw = readLab(paths);
  if (!raw) return null;
  try {
    const parsed = parseYaml(raw) as { results_repository?: { url?: unknown; branch?: unknown; token_env?: unknown } } | null;
    const repo = parsed?.results_repository;
    if (!repo || typeof repo.url !== "string" || !repo.url.trim()) return null;
    const u = new URL(repo.url.trim());
    if (u.hostname !== "github.com") return null;
    const slug = u.pathname.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) return null;
    const branch = typeof repo.branch === "string" && repo.branch.trim() ? repo.branch.trim() : "main";
    const tokenEnv = typeof repo.token_env === "string" && repo.token_env.trim() ? repo.token_env.trim() : "EVERLOOP_GITHUB_TOKEN";
    return { url: repo.url.trim(), slug, branch, tokenEnv };
  } catch {
    return null;
  }
}

export function vaultStatus(paths: Paths): VaultStatus | null {
  const repo = readVaultRepo(paths);
  if (!repo) return null;
  const hasToken = Boolean(process.env[repo.tokenEnv]?.trim());
  const hasLocalProjects = listTopics(paths).length > 0 || listBuilds(paths).length > 0;
  return {
    repoSlug: repo.slug,
    tokenEnv: repo.tokenEnv,
    hasToken,
    needsRestore: !hasLocalProjects,
  };
}

/** Strict allowlist of git-ignored studio files permitted in the private backup vault. */
export function isSafeVaultRelPath(rel: string): boolean {
  if (!rel || rel.includes("\0") || rel.includes("\\") || rel.startsWith("/") || rel.endsWith("/")) return false;
  const parts = rel.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p === ".git" || p.startsWith(".env"))) return false;

  if (rel === "BIBLIA-CONCEPTUAL.md") return true;
  if (parts[0] === "rules" && parts.length === 2 && /^[\w-]+\.md$/.test(parts[1]!)) return true;
  if (parts[0] === "topics" && parts.length >= 2) {
    // Reject temporary atomic write files if any exist mid-write.
    if (/\.\d+\.tmp$/.test(rel)) return false;
    return true;
  }
  if (parts[0] === ".everloop") {
    if (
      rel === ".everloop/active-topic" ||
      rel === ".everloop/mobile-app.json" ||
      rel === ".everloop/skills.json" ||
      rel === ".everloop/floors.json"
    ) {
      return true;
    }
    if (parts.length === 4 && parts[1] === "topics" && /^[\w-]+$/.test(parts[2]!) && parts[3] === "state.json") return true;
    return false;
  }
  return false;
}

function isBinaryVaultPath(rel: string): boolean {
  return /\.(jpe?g|png|webp)$/i.test(rel);
}

interface LocalVaultFile {
  rel: string;
  binary: boolean;
  text?: string;
  bytes: Buffer;
}

function collectLocalVaultFiles(root: string): LocalVaultFile[] {
  const candidates: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) candidates.push(full);
    }
  };

  if (existsSync(join(root, "BIBLIA-CONCEPTUAL.md"))) candidates.push(join(root, "BIBLIA-CONCEPTUAL.md"));
  walk(join(root, "topics"));
  walk(join(root, "rules"));
  for (const meta of ["active-topic", "mobile-app.json", "skills.json", "floors.json"]) {
    const f = join(root, ".everloop", meta);
    if (existsSync(f)) candidates.push(f);
  }
  walk(join(root, ".everloop", "topics"));

  const out: LocalVaultFile[] = [];
  for (const full of candidates) {
    const rel = relative(root, full).replace(/\\/g, "/");
    if (!isSafeVaultRelPath(rel)) continue;
    if (isBinaryVaultPath(rel)) {
      out.push({ rel, binary: true, bytes: readFileSync(full) });
    } else {
      const text = readFileSync(full, "utf8").replace(/\r\n/g, "\n");
      out.push({ rel, binary: false, text, bytes: Buffer.from(text, "utf8") });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

export function gitBlobShaBuffer(buf: Buffer): string {
  return createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
}

export function gitBlobSha(utf8Content: string): string {
  return gitBlobShaBuffer(Buffer.from(utf8Content, "utf8"));
}

function writeAtomic(file: string, content: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  if (typeof content === "string") writeFileSync(tmp, content, "utf8");
  else writeFileSync(tmp, content);
  renameSync(tmp, file);
}

async function ghJson<T>(url: string, headers: Record<string, string>, init: RequestInit | undefined, fetcher: typeof fetch): Promise<T> {
  const res = await fetcher(url, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("GitHub rechazó el token (401/403). Verifica que tenga permiso 'Contents: Read and write' sobre tu repositorio privado de resultados.");
  }
  if (res.status === 404) {
    throw new Error("No se encontró el repositorio privado o aún no tiene permisos con este token (404).");
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`GitHub respondió ${res.status}: ${txt.slice(0, 180)}`);
  }
  return (await res.json()) as T;
}

/** Backs up local private studio files (`topics`, `rules`, `BIBLIA-CONCEPTUAL.md`, `.everloop` state) to the private GitHub repo. */
export async function backupPrivateVault(
  paths: Paths,
  fetcher: typeof fetch = fetch,
): Promise<{ backedUp: number; changed: number; repoSlug: string }> {
  const repo = readVaultRepo(paths);
  if (!repo) throw new Error("No hay repositorio de resultados configurado en lab.yaml.");
  const token = process.env[repo.tokenEnv]?.trim();
  if (!token) throw new Error(`Falta ${repo.tokenEnv} en Equipo y ajustes -> Llaves y tokens.`);

  const baseApi = `https://api.github.com/repos/${repo.slug}`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-private-vault",
    "content-type": "application/json",
  };

  const repoInfo = await ghJson<{ private?: boolean }>(baseApi, headers, undefined, fetcher);
  if (repoInfo.private !== true) {
    throw new Error(`Por seguridad, EverLoop bloqueó el respaldo: ${repo.slug} NO es un repositorio privado.`);
  }

  const localFiles = collectLocalVaultFiles(paths.root);
  if (!localFiles.length) {
    throw new Error("No hay canales ni archivos locales que respaldar todavía.");
  }

  const ref = await ghJson<{ object: { sha: string } }>(`${baseApi}/git/ref/heads/${encodeURIComponent(repo.branch)}`, headers, undefined, fetcher);
  const parentSha = ref.object.sha;
  const parentCommit = await ghJson<{ tree: { sha: string } }>(`${baseApi}/git/commits/${parentSha}`, headers, undefined, fetcher);
  const baseTreeSha = parentCommit.tree.sha;
  const remoteTree = await ghJson<{ tree: Array<{ path: string; type: string; sha: string }> }>(
    `${baseApi}/git/trees/${baseTreeSha}?recursive=1`,
    headers,
    undefined,
    fetcher,
  );

  const remoteShas = new Map<string, string>();
  for (const entry of remoteTree.tree) {
    if (entry.type === "blob") remoteShas.set(entry.path, entry.sha);
  }

  const treeChanges: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }> = [];
  const localVaultPaths = new Set<string>();

  for (const file of localFiles) {
    const vaultPath = `${VAULT_PREFIX}${file.rel}`;
    localVaultPaths.add(vaultPath);
    const expectedSha = gitBlobShaBuffer(file.bytes);
    const needsVaultUpdate = remoteShas.get(vaultPath) !== expectedSha;
    const needsRootBibleUpdate = file.rel === "BIBLIA-CONCEPTUAL.md" && remoteShas.get("BIBLIA-CONCEPTUAL.md") !== expectedSha;

    if (!needsVaultUpdate && !needsRootBibleUpdate) continue;

    const blob = await ghJson<{ sha: string }>(
      `${baseApi}/git/blobs`,
      headers,
      {
        method: "POST",
        body: JSON.stringify(
          file.binary
            ? { content: file.bytes.toString("base64"), encoding: "base64" }
            : { content: file.text ?? "", encoding: "utf-8" },
        ),
      },
      fetcher,
    );
    if (needsVaultUpdate) {
      treeChanges.push({ path: vaultPath, mode: "100644", type: "blob", sha: blob.sha });
    }
    if (needsRootBibleUpdate) {
      treeChanges.push({ path: "BIBLIA-CONCEPTUAL.md", mode: "100644", type: "blob", sha: blob.sha });
    }
  }

  // Clean up files removed locally from private-studio-backup/
  for (const remotePath of remoteShas.keys()) {
    if (!remotePath.startsWith(VAULT_PREFIX)) continue;
    const rel = remotePath.slice(VAULT_PREFIX.length);
    if (isSafeVaultRelPath(rel) && !localVaultPaths.has(remotePath)) {
      treeChanges.push({ path: remotePath, mode: "100644", type: "blob", sha: null });
    }
  }

  if (!treeChanges.length) {
    return { backedUp: localFiles.length, changed: 0, repoSlug: repo.slug };
  }

  const newTree = await ghJson<{ sha: string }>(
    `${baseApi}/git/trees`,
    headers,
    { method: "POST", body: JSON.stringify({ base_tree: baseTreeSha, tree: treeChanges }) },
    fetcher,
  );
  const commit = await ghJson<{ sha: string }>(
    `${baseApi}/git/commits`,
    headers,
    {
      method: "POST",
      body: JSON.stringify({
        message: `Sync private studio backup (${treeChanges.length} updated, ${localFiles.length} total)`,
        tree: newTree.sha,
        parents: [parentSha],
      }),
    },
    fetcher,
  );
  await ghJson(
    `${baseApi}/git/refs/heads/${encodeURIComponent(repo.branch)}`,
    headers,
    { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) },
    fetcher,
  );

  return { backedUp: localFiles.length, changed: treeChanges.length, repoSlug: repo.slug };
}

/** Restores `topics/**`, `rules/*.md`, `BIBLIA-CONCEPTUAL.md`, and `.everloop` resource IDs from the private GitHub repo. */
export async function restorePrivateVault(
  paths: Paths,
  fetcher: typeof fetch = fetch,
): Promise<{ restored: number; topics: string[]; repoSlug: string }> {
  const repo = readVaultRepo(paths);
  if (!repo) throw new Error("No hay repositorio de resultados configurado en lab.yaml.");
  const token = process.env[repo.tokenEnv]?.trim();
  if (!token) throw new Error(`Pega primero tu ${repo.tokenEnv} para acceder a ${repo.slug}.`);

  const baseApi = `https://api.github.com/repos/${repo.slug}`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "everloop-private-vault",
  };

  const repoInfo = await ghJson<{ private?: boolean }>(baseApi, headers, undefined, fetcher);
  if (repoInfo.private !== true) {
    throw new Error(`Por seguridad, EverLoop bloqueó la restauración: ${repo.slug} NO es privado.`);
  }

  const ref = await ghJson<{ object: { sha: string } }>(`${baseApi}/git/ref/heads/${encodeURIComponent(repo.branch)}`, headers, undefined, fetcher);
  const commit = await ghJson<{ tree: { sha: string } }>(`${baseApi}/git/commits/${ref.object.sha}`, headers, undefined, fetcher);
  const remoteTree = await ghJson<{ tree: Array<{ path: string; type: string; sha: string }> }>(
    `${baseApi}/git/trees/${commit.tree.sha}?recursive=1`,
    headers,
    undefined,
    fetcher,
  );

  const entries = remoteTree.tree
    .filter((e) => e.type === "blob" && e.path.startsWith(VAULT_PREFIX))
    .map((e) => ({ rel: e.path.slice(VAULT_PREFIX.length), sha: e.sha }))
    .filter((e) => isSafeVaultRelPath(e.rel));

  if (!entries.length) {
    throw new Error(`No se encontró ningún respaldo bajo ${VAULT_PREFIX} en ${repo.slug}.`);
  }

  const batchSize = 6;
  for (let i = 0; i < entries.length; i += batchSize) {
    const slice = entries.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (entry) => {
        const blob = await ghJson<{ content?: string; encoding?: string }>(
          `${baseApi}/git/blobs/${entry.sha}`,
          headers,
          undefined,
          fetcher,
        );
        if (isBinaryVaultPath(entry.rel)) {
          const buf =
            blob.encoding === "base64"
              ? Buffer.from((blob.content ?? "").replace(/\s+/g, ""), "base64")
              : Buffer.from(blob.content ?? "", "utf8");
          writeAtomic(join(paths.root, entry.rel), buf);
        } else {
          const text =
            blob.encoding === "base64"
              ? Buffer.from((blob.content ?? "").replace(/\s+/g, ""), "base64").toString("utf8")
              : (blob.content ?? "");
          writeAtomic(join(paths.root, entry.rel), text);
        }
      }),
    );
  }

  const topics = listTopics(paths);
  const currentActive = activeTopic(paths);
  if (topics.length > 0 && (!currentActive || !topics.includes(currentActive))) {
    setActiveTopic(paths, topics.includes("oiga-esto") ? "oiga-esto" : topics[0]!);
  }

  return { restored: entries.length, topics, repoSlug: repo.slug };
}

// Debounced background vault sync so day-to-day idea/rule changes stay backed up automatically.
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleVaultBackup(paths: Paths, delayMs = 4_000): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  const st = vaultStatus(paths);
  if (!st || !st.hasToken || st.needsRestore) return;
  const prev = pendingTimers.get(paths.root);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    pendingTimers.delete(paths.root);
    void backupPrivateVault(paths).catch(() => {
      // Quiet background sync; manual backup reports any error directly.
    });
  }, delayMs);
  timer.unref?.();
  pendingTimers.set(paths.root, timer);
}

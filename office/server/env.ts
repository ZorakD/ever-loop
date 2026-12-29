import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { credentialHint } from "../../src/anthropic/client.ts";
import { isEnvFromFile, loadEnvFile } from "../../src/cli/commands.ts";
import { VERCEL_KEY_PAGE } from "../../src/previews.ts";
import type { EnvKeyInfo, EnvKeyName } from "./types.ts";

/**
 * Manage the local .env file safely from the office. Only an explicit list of
 * keys can be edited, values are never sent back to the browser once saved,
 * and writes go only to the git-ignored .env file with owner-only permissions.
 */

export const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "EVERLOOP_GITHUB_TOKEN",
  "GEMINI_API_KEY",
  "EVERLOOP_VERCEL_TOKEN",
] as const;

interface EnvSpec {
  name: EnvKeyName;
  label: string;
  secret: boolean;
  required: boolean;
  about: string;
  placeholder: string;
  helpLabel?: string;
  helpUrl?: string;
}

const SPECS: readonly EnvSpec[] = [
  {
    name: "ANTHROPIC_API_KEY",
    label: "Anthropic API key",
    secret: true,
    required: true,
    about: "Conecta EverLoop con Claude Managed Agents. Opcional si ya iniciaste sesión con `ant auth login`.",
    placeholder: "sk-ant-api03-...",
    helpLabel: "Crear una llave en Anthropic Console",
    helpUrl: "https://platform.claude.com/settings/keys",
  },
  {
    name: "EVERLOOP_GITHUB_TOKEN",
    label: "GitHub token (Bóveda privada + resultados)",
    secret: true,
    required: false,
    about: "Token fine-grained con Contents: Read and write solo para tu repositorio privado de resultados. Sincroniza tu celular, respalda tus ideas/reglas/canales automáticamente y los restaura al instante si formateas o cambias de PC.",
    placeholder: "github_pat_...",
    helpLabel: "Crear token fine-grained en GitHub",
    helpUrl: "https://github.com/settings/personal-access-tokens/new?name=EverLoop+results&expires_in=90&contents=write",
  },
  {
    name: "GEMINI_API_KEY",
    label: "Google AI Studio key (Bocetos de portada IA)",
    secret: true,
    required: false,
    about: "Opcional. Permite generar bocetos visuales de portada o thumbnail (~$0.03 por imagen 1K) dentro de la ficha de cualquier idea usando Google AI Studio.",
    placeholder: "AIza...",
    helpLabel: "Obtener llave en Google AI Studio",
    helpUrl: "https://aistudio.google.com/apikey",
  },
  {
    name: "EVERLOOP_VERCEL_TOKEN",
    label: "Vercel token",
    secret: true,
    required: false,
    about: "Opcional. Permite ver previews de sitios web construidos por el equipo en Vercel. Se queda en este PC.",
    placeholder: "vcp_...",
    helpLabel: "Crear token en Vercel",
    helpUrl: VERCEL_KEY_PAGE,
  },
];

/** Show only the last 4 characters of a long secret so the browser never receives the full value. */
export function maskSecret(value: string): string {
  return value.length >= 12 ? `••••${value.slice(-4)}` : "••••••••";
}

function readRawEnvFile(root: string): Record<string, string | undefined> {
  const file = join(root, ".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

export function readEnvSettings(root: string): EnvKeyInfo[] {
  const parsed = readRawEnvFile(root);
  const anthropicSource = credentialHint();
  return SPECS.map((spec) => {
    const fileValue = parsed[spec.name]?.trim() || "";
    const envValue = process.env[spec.name]?.trim() || "";
    const fromShell = Boolean(envValue) && !isEnvFromFile(spec.name);
    let source: EnvKeyInfo["source"];
    if (fromShell) source = "shell";
    else if (fileValue) source = "file";
    else if (spec.name === "ANTHROPIC_API_KEY" && anthropicSource !== "none found") source = "profile";
    else source = "missing";

    const active = fromShell ? envValue : fileValue;
    const preview = active ? (spec.secret ? maskSecret(active) : active) : null;
    return {
      ...spec,
      source,
      inFile: Boolean(fileValue),
      preview,
    };
  });
}

function formatEnvValue(value: string): string {
  if (/[\s#"'`$\\]/.test(value)) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

export function writeEnvKey(root: string, name: EnvKeyName, value: string | null): { shellOverride: boolean } {
  if (value !== null) {
    if (!value) throw new Error("enter a value first");
    if (/[\r\n\0]/.test(value)) throw new Error("the value must be a single line");
  }
  const file = join(root, ".env");
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "# Local settings for EverLoop (ignored by git). Never commit real values.\n";
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  const matcher = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
  const next: string[] = [];
  let replaced = false;
  for (const line of lines) {
    if (matcher.test(line)) {
      if (value !== null && !replaced) {
        next.push(`${name}=${formatEnvValue(value)}`);
        replaced = true;
      }
      continue;
    }
    next.push(line);
  }
  if (value !== null && !replaced) next.push(`${name}=${formatEnvValue(value)}`);

  const content = next.join(eol) + eol;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows does not enforce POSIX mode bits.
  }
  loadEnvFile(root);
  const shellOverride = Boolean(process.env[name]) && !isEnvFromFile(name);
  return { shellOverride };
}

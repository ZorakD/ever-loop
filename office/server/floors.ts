import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { listTopics, loadProject } from "../../src/config/load.ts";
import { projectDir, type Paths } from "../../src/paths.ts";
import { activeTopic, EXPLORATION_TOPIC, setActiveTopic } from "../../src/topics.ts";
import type { FloorManageRow, Mode } from "./types.ts";
import { scheduleVaultBackup } from "./vault.ts";

/**
 * Discreet studio floor metadata (`.everloop/floors.json`):
 * - Custom short HUD labels per floor (`labels`)
 * - Non-destructive hidden/archived floor list (`archived`) so floors can be
 *   tucked away from the 3D building and channel bar with 1-click restore and
 *   zero deleted files.
 */

const DEFAULT_FLOOR_LABELS: Record<string, string> = {
  "oiga-esto": "Oiga esto",
  "zorak-d": "ZorakD",
};

export interface FloorsMeta {
  archived: string[];
  labels: Record<string, string>;
}

function floorsFile(paths: Paths): string {
  return join(paths.state, "floors.json");
}

function writeAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, file);
}

export function readFloorsMeta(paths: Paths): FloorsMeta {
  const file = floorsFile(paths);
  if (!existsSync(file)) return { archived: [], labels: {} };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { archived?: unknown; labels?: unknown };
    const archived = Array.isArray(raw.archived)
      ? [...new Set(raw.archived.filter((x): x is string => typeof x === "string" && x.trim().length > 0))]
      : [];
    const labels: Record<string, string> = {};
    if (raw.labels && typeof raw.labels === "object") {
      for (const [k, v] of Object.entries(raw.labels as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) labels[k] = v.trim().slice(0, 36);
      }
    }
    return { archived, labels };
  } catch {
    return { archived: [], labels: {} };
  }
}

function writeFloorsMeta(paths: Paths, meta: FloorsMeta): void {
  writeAtomic(floorsFile(paths), JSON.stringify(meta, null, 2) + "\n");
}

export function floorShortLabel(paths: Paths, id: string, meta = readFloorsMeta(paths)): string {
  const custom = meta.labels[id]?.trim();
  if (custom) return custom;
  if (DEFAULT_FLOOR_LABELS[id]) return DEFAULT_FLOOR_LABELS[id]!;
  try {
    const title = loadProject(paths, id).config.title.trim();
    if (title) return title.slice(0, 28);
  } catch {}
  return id;
}

export function listStudioFloors(paths: Paths): FloorManageRow[] {
  const meta = readFloorsMeta(paths);
  const archivedSet = new Set(meta.archived);
  const current = activeTopic(paths);
  const topics = listTopics(paths).filter((t) => t !== EXPLORATION_TOPIC);

  return topics.map((id) => {
    let title = id;
    let mode: Mode = "content";
    try {
      const cfg = loadProject(paths, id).config;
      title = cfg.title;
      mode = cfg.mode;
    } catch {}
    return {
      id,
      label: floorShortLabel(paths, id, meta),
      title,
      mode,
      active: id === current,
      archived: archivedSet.has(id),
    };
  });
}

export function visibleContentChannels(paths: Paths): Array<{ id: string; label: string; title?: string }> {
  const meta = readFloorsMeta(paths);
  const archivedSet = new Set(meta.archived);
  const allContent: Array<{ id: string; label: string; title?: string }> = [];
  for (const id of listTopics(paths)) {
    if (id === EXPLORATION_TOPIC) continue;
    try {
      const cfg = loadProject(paths, id).config;
      if (cfg.mode !== "content") continue;
      allContent.push({
        id,
        label: floorShortLabel(paths, id, meta),
        ...(cfg.title ? { title: cfg.title } : {}),
      });
    } catch {}
  }
  const visible = allContent.filter((c) => !archivedSet.has(c.id));
  // Safety invariant: always keep at least 1 floor visible in the studio.
  if (visible.length > 0) return visible;
  return allContent.slice(0, 1);
}

function formatYamlScalar(text: string): string {
  return JSON.stringify(text.trim());
}

export function renameStudioFloor(
  paths: Paths,
  topic: string,
  opts: { label: string; title: string },
): { label: string; title: string } {
  const loaded = loadProject(paths, topic);
  const cleanLabel = opts.label.trim().slice(0, 36);
  const cleanTitle = opts.title.trim().slice(0, 120);
  if (cleanLabel.length < 2) throw new Error("escribe un nombre corto de al menos 2 caracteres");
  if (cleanTitle.length < 2) throw new Error("escribe un título de al menos 2 caracteres");

  const yamlPath = join(projectDir(paths, topic), "everloop.yaml");
  const rawYaml = readFileSync(yamlPath, "utf8");
  const eol = rawYaml.includes("\r\n") ? "\r\n" : "\n";
  const hasTitleLine = /^title:\s*.*$/m.test(rawYaml);
  const updatedYaml = hasTitleLine
    ? rawYaml.replace(/^title:\s*.*$/m, `title: ${formatYamlScalar(cleanTitle)}`)
    : `title: ${formatYamlScalar(cleanTitle)}${eol}${rawYaml}`;

  writeAtomic(yamlPath, updatedYaml);
  // Verify the updated YAML still parses cleanly against the project schema.
  const verified = loadProject(paths, topic);
  if (verified.findings.some((f) => f.severity === "error")) {
    writeAtomic(yamlPath, rawYaml);
    throw new Error("no se pudo actualizar el título en everloop.yaml");
  }

  const meta = readFloorsMeta(paths);
  meta.labels[topic] = cleanLabel;
  writeFloorsMeta(paths, meta);
  scheduleVaultBackup(paths);
  return { label: cleanLabel, title: loaded.config.title === cleanTitle ? cleanTitle : verified.config.title };
}

export function setFloorArchived(
  paths: Paths,
  topic: string,
  archived: boolean,
): { label: string; switchedTo: string | null } {
  loadProject(paths, topic);
  const meta = readFloorsMeta(paths);
  const label = floorShortLabel(paths, topic, meta);
  const allTopics = listTopics(paths).filter((t) => t !== EXPLORATION_TOPIC);
  const archivedSet = new Set(meta.archived);

  if (archived) {
    const remaining = allTopics.filter((t) => t !== topic && !archivedSet.has(t));
    if (remaining.length === 0) {
      throw new Error("debe quedar al menos un piso activo y visible en el edificio");
    }
    archivedSet.add(topic);
    meta.archived = [...archivedSet];
    writeFloorsMeta(paths, meta);

    let switchedTo: string | null = null;
    if (activeTopic(paths) === topic) {
      switchedTo = remaining[0]!;
      setActiveTopic(paths, switchedTo);
    }
    scheduleVaultBackup(paths);
    return { label, switchedTo };
  }

  archivedSet.delete(topic);
  meta.archived = [...archivedSet];
  writeFloorsMeta(paths, meta);
  scheduleVaultBackup(paths);
  return { label, switchedTo: null };
}

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { FILES_EXCLUDES, listFiles } from "./anthropic/attachment.ts";
import type { Role } from "./anthropic/resources.ts";
import { READY_SKILLS, skillId, type ReadySkill } from "./config/schema.ts";
import type { Paths } from "./paths.ts";

/**
 * Skills: playbooks and specialist know-how in `skills/<id>/SKILL.md` that an
 * agent opens only when a task needs it. Keeping them off by default and turning
 * on only what fits each role saves context tokens and keeps focus sharp.
 */

export class SkillError extends Error {}

export const SKILL_GROUPS = {
  writing: "Escritura y contenido",
  research: "Investigación y análisis",
  design: "Diseño",
  testing: "Revisión y QA",
  code: "Código",
  other: "Otros",
} as const;
export type SkillGroup = keyof typeof SKILL_GROUPS;

const catalogSchema = z.record(
  skillId,
  z
    .object({
      title: z.string(),
      group: z.enum(Object.keys(SKILL_GROUPS) as [SkillGroup, ...SkillGroup[]]),
      what: z.string(),
      by: z.string(),
      url: z.string().startsWith("https://github.com/"),
      license: z.string(),
    })
    .strict(),
);

export interface Skill {
  id: string;
  title: string;
  group: SkillGroup;
  what: string;
  about: string;
  source: { by: string; url: string; license: string } | null;
  programs: boolean;
  files: string[];
  problem: string | null;
}

const MAX_ABOUT = 1024;
const MAX_BYTES = 30_000_000;
const MAIN = "SKILL.md";
const CATALOG = "catalog.yaml";
const PROGRAMS = /\.(py|js|mjs|cjs|ts|sh|bash|rb|pl)$/;

export const SUITS: Record<Role, SkillGroup | null> = {
  manager: "writing",
  researcher: "research",
  designer: "writing",
  developer: "code",
  tester: "writing",
};

export function isReadySkill(id: string): id is ReadySkill {
  return Object.hasOwn(READY_SKILLS, id);
}

export function skillFolder(p: Paths, id: string): string {
  return join(p.skills, id);
}

export const contentsOf = (p: Paths, id: string) => ({ dir: skillFolder(p, id), excludes: FILES_EXCLUDES });

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();

function readCatalog(p: Paths): z.infer<typeof catalogSchema> {
  const file = join(p.skills, CATALOG);
  if (!existsSync(file)) return {};
  const r = catalogSchema.safeParse(parse(readFileSync(file, "utf8")) ?? {});
  if (!r.success) throw new SkillError(`${file}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

export function readSkill(p: Paths, id: string, catalog = readCatalog(p)): Skill | null {
  if (!skillId.safeParse(id).success || !isFolder(skillFolder(p, id))) return null;
  return readFolder(p, id, catalog);
}

function readFolder(p: Paths, id: string, catalog: z.infer<typeof catalogSchema>): Skill {
  const { dir, excludes } = contentsOf(p, id);
  const files = listFiles(dir, excludes);
  const { title, group, what, ...source } = catalog[id] ?? { title: id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " "), group: "other" as const, what: "" };
  const skill: Skill = { id, title, group, what, about: "", source: "by" in source ? (source as Skill["source"]) : null, programs: files.some((f) => PROGRAMS.test(f)), files, problem: null };
  const wrong = (problem: string) => ({ ...skill, problem });
  const name = skillId.safeParse(id);
  if (!name.success) return wrong(`its folder has a name that is not allowed: ${name.error.issues[0]!.message}`);
  if (!files.includes(MAIN)) return wrong(`it has no file ${MAIN}`);
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readFileSync(join(dir, MAIN), "utf8"))?.[1];
  let said: unknown;
  try {
    said = head === undefined ? null : parse(head);
  } catch {
    return wrong(`the lines between the two --- at the top of its ${MAIN} cannot be read. A text with a colon in it needs quotes`);
  }
  const { name: called, description } = (said && typeof said === "object" ? said : {}) as Record<string, unknown>;
  if (typeof called !== "string" || typeof description !== "string" || !description.trim()) return wrong(`its ${MAIN} has to begin with a name and a description, between two lines with ---`);
  skill.about = description.replace(/\s+/g, " ").trim();
  skill.what ||= skill.about;
  if (called !== id) return wrong(`its ${MAIN} calls it "${called}", but its folder "${id}". Both have to be the same`);
  if (skill.about.length > MAX_ABOUT) return wrong(`its description takes ${skill.about.length} characters, and ${MAX_ABOUT} are allowed`);
  if (/<\/?[a-z][^>]*>/i.test(skill.about)) return wrong("its description cannot contain tags in angle brackets");
  const bytes = files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
  return bytes < MAX_BYTES ? skill : wrong(`its files are ${Math.round(bytes / 1_000_000)} MB together, and 30 MB are allowed`);
}

export function listSkills(p: Paths): Skill[] {
  if (!isFolder(p.skills)) return [];
  const catalog = readCatalog(p);
  const place = (s: Skill) => [Object.keys(SKILL_GROUPS).indexOf(s.group), Object.keys(catalog).indexOf(s.id)] as const;
  return readdirSync(p.skills)
    .filter((d) => !d.startsWith(".") && isFolder(join(p.skills, d)))
    .sort()
    .map((id) => readFolder(p, id, catalog))
    .sort((a, b) => place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1]);
}

export function requireSkill(p: Paths, id: string): Skill {
  const skill = readSkill(p, id);
  if (!skill) throw new SkillError(`no existe el skill "${id}"`);
  if (skill.problem) throw new SkillError(`el skill "${id}" no se puede usar: ${skill.problem}`);
  return skill;
}

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { EFFORT_NOTES, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../../src/anthropic/pricing.ts";
import { memberSettings, roleHasBash, rolesOf, skillsOf, type Role } from "../../src/anthropic/resources.ts";
import { loadProject } from "../../src/config/load.ts";
import { EFFORT_LEVELS, MODEL_IDS, READY_SKILLS, type ProjectConfig } from "../../src/config/schema.ts";
import { CONFIG_FILE, projectDir, type Paths } from "../../src/paths.ts";
import { listSkills, SKILL_GROUPS, SUITS, type SkillGroup } from "../../src/skills.ts";
import type { TeamConfigView } from "./types.ts";

const TEAM_YAML_KEY: Record<Role, keyof ProjectConfig["team"]> = {
  manager: "manager",
  researcher: "researchers",
  designer: "designers",
  developer: "developers",
  tester: "testers",
};

const MODEL_ORDER: readonly (typeof MODEL_IDS)[number][] = [
  "claude-haiku-5-5",
  "claude-sonnet-5-6",
  "claude-opus-5-6",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-fable-5-2",
];

export function readTeamConfig(paths: Paths, topic: string): TeamConfigView {
  const { config } = loadProject(paths, topic);
  const roles = rolesOf(config);
  const skills = listSkills(paths);

  const members = roles.map((role) => {
    const m = role === "manager" ? config.team.manager : memberSettings(config, role);
    return {
      role,
      model: m.model,
      effort: m.effort,
      skills: skillsOf(config, role),
      hasBash: roleHasBash(role),
      suitedGroup: SUITS[role],
    };
  });

  const models = MODEL_ORDER.map((id) => {
    const price = MODEL_PRICES[id]!;
    return {
      id,
      title: modelTitle(id),
      inputPerMTok: price.inputPerMTok,
      outputPerMTok: price.outputPerMTok,
      note: MODEL_NOTES[id] ?? "",
    };
  });

  const efforts = EFFORT_LEVELS.map((id) => ({
    id,
    title: EFFORT_NOTES[id]?.title ?? id,
    about: EFFORT_NOTES[id]?.about ?? "",
  }));

  const READY_ES: Record<string, { title: string; what: string }> = {
    pdf: { title: "Documentos PDF", what: "Lee, rellena y genera archivos PDF limpios." },
    docx: { title: "Documentos Word (.docx)", what: "Crea y edita documentos Word estructurados." },
    pptx: { title: "Presentaciones (.pptx)", what: "Arma diapositivas y presentaciones visuales." },
    xlsx: { title: "Hojas de cálculo (.xlsx)", what: "Crea y analiza tablas y hojas de Excel." },
  };
  const readySkills = Object.entries(READY_SKILLS).map(([id, info]) => ({
    id,
    title: READY_ES[id]?.title ?? info.title,
    group: "other" as SkillGroup,
    groupLabel: "Documentos (Anthropic)",
    what: READY_ES[id]?.what ?? info.about,
    programs: true,
    problem: null,
  }));

  const catalogSkills = skills.map((s) => ({
    id: s.id,
    title: s.title,
    group: s.group,
    groupLabel: SKILL_GROUPS[s.group],
    what: s.what,
    programs: s.programs,
    problem: s.problem,
  }));

  return {
    topic,
    members,
    models,
    efforts,
    skills: [...catalogSkills, ...readySkills],
  };
}

export function updateTeamMember(
  paths: Paths,
  topic: string,
  role: Role,
  patch: { model?: string; effort?: string; skills?: string[] },
): void {
  const file = join(projectDir(paths, topic), CONFIG_FILE);
  const before = readFileSync(file, "utf8");
  const doc = parseDocument(before);
  const key = TEAM_YAML_KEY[role];

  if (patch.model !== undefined) doc.setIn(["team", key, "model"], patch.model);
  if (patch.effort !== undefined) doc.setIn(["team", key, "effort"], patch.effort);
  if (patch.skills !== undefined) {
    const unique = [...new Set(patch.skills)];
    if (unique.length) doc.setIn(["team", key, "skills"], unique);
    else doc.deleteIn(["team", key, "skills"]);
  }

  const next = doc.toString();
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, next, "utf8");
  renameSync(tmp, file);

  try {
    loadProject(paths, topic);
  } catch (err) {
    writeFileSync(file, before, "utf8");
    throw err;
  }
}

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { mergeConfig } from "../src/config/load.ts";
import { projectConfigSchema, type ProjectConfig } from "../src/config/schema.ts";

export const ROOT = join(import.meta.dirname, "..");

export function tempDir(prefix = "everloop-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The limits tests assume, whatever the owner has set in lab.yaml. */
const TEST_BUDGET = { session_usd: 10, daily_usd: 10, monthly_usd: 250 };

/** A copy of the workspace that does not depend on the owner's limits or results repository. */
export function copyWorkspace(opts: { harness?: boolean; includeRepoTopics?: boolean } = {}): string {
  const root = tempDir();
  const baseItems = opts.includeRepoTopics
    ? ["lab.yaml", "topics", "prompts", "package.json", "research/exploration"]
    : ["lab.yaml", "prompts", "package.json", "research/exploration"];
  for (const item of baseItems) cpSync(join(ROOT, item), join(root, item), { recursive: true });
  for (const fixture of ["video-upscaling", "exploration"]) cpSync(join(ROOT, "tests", "fixtures", fixture), join(root, "topics", fixture), { recursive: true });
  let lab = readFileSync(join(root, "lab.yaml"), "utf8")
    .replace(/^results_repository:\r?\n(  .*\r?\n)+/m, "")
    .replace(/monthly_credits_usd:\s*[\d.]+/m, "monthly_credits_usd: 250");
  for (const [key, usd] of Object.entries(TEST_BUDGET)) lab = lab.replace(new RegExp(`^  ${key}: [\\d.]+`, "m"), `  ${key}: ${usd}`);
  writeFileSync(join(root, "lab.yaml"), lab);
  if (opts.harness === false) {
    // Nothing needs packing then.
    const topic = join(root, "topics/video-upscaling/everloop.yaml");
    writeFileSync(topic, readFileSync(topic, "utf8").replace(/^harness:\r?\n(  .*\r?\n)+/m, ""));
  }
  return root;
}

/** A real topic merged with lab.yaml, optionally modified. */
export function projectConfig(patch: (raw: Record<string, any>) => void = () => {}, topic = "video-upscaling"): ProjectConfig {
  const read = (file: string) => parse(readFileSync(join(ROOT, file), "utf8"));
  const topicYaml = ["video-upscaling", "exploration"].includes(topic) ? `tests/fixtures/${topic}/everloop.yaml` : `topics/${topic}/everloop.yaml`;
  const raw = structuredClone(mergeConfig(read("lab.yaml"), read(topicYaml))) as Record<string, any>;
  delete raw.results_repository; // tests that need one set their own
  Object.assign(raw.budget, TEST_BUDGET);
  patch(raw);
  return projectConfigSchema.parse(raw);
}

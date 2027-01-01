import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseDocument } from "yaml";
import type { Paths } from "../../src/paths.ts";

export interface BudgetLimitsInput {
  sessionUsd: number;
  dailyUsd: number;
  monthlyUsd: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Updates `budget.session_usd`, `budget.daily_usd`, and `budget.monthly_usd` in
 * `lab.yaml` while preserving YAML comments and all other configuration keys.
 */
export function updateBudgetLimits(paths: Paths, next: BudgetLimitsInput): BudgetLimitsInput {
  const sessionUsd = round2(next.sessionUsd);
  const dailyUsd = round2(next.dailyUsd);
  const monthlyUsd = round2(next.monthlyUsd);

  if (!Number.isFinite(sessionUsd) || sessionUsd < 0.5) {
    throw new Error("El tope por jornada debe ser de al menos $0.50.");
  }
  if (!Number.isFinite(dailyUsd) || dailyUsd < sessionUsd) {
    throw new Error(`El límite diario ($${dailyUsd.toFixed(2)}) no puede ser menor que el tope por jornada ($${sessionUsd.toFixed(2)}).`);
  }
  if (!Number.isFinite(monthlyUsd) || monthlyUsd < dailyUsd) {
    throw new Error(`El límite mensual ($${monthlyUsd.toFixed(2)}) no puede ser menor que el límite diario ($${dailyUsd.toFixed(2)}).`);
  }
  if (!existsSync(paths.lab)) {
    throw new Error("No se encontró lab.yaml en este estudio.");
  }

  const raw = readFileSync(paths.lab, "utf8");
  const doc = parseDocument(raw);
  doc.setIn(["budget", "session_usd"], sessionUsd);
  doc.setIn(["budget", "daily_usd"], dailyUsd);
  doc.setIn(["budget", "monthly_usd"], monthlyUsd);

  const tmp = `${paths.lab}.${process.pid}.tmp`;
  writeFileSync(tmp, String(doc));
  renameSync(tmp, paths.lab);

  return { sessionUsd, dailyUsd, monthlyUsd };
}

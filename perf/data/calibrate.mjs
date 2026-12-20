#!/usr/bin/env node
// Turn three report-only baseline runs into enforced p95 budgets: the enforced value is 1.5x the
// worst p95 observed, a regression tripwire with headroom rather than a user-facing SLO.
//
// Not unit-tested (it reads the filesystem): the arithmetic is one line and its inputs are the
// operator's own baseline files.
//
//   node data/calibrate.mjs <machineClass> <profile> <rows>
//
// Reads perf/results/baseline-*.json — each `{ "endpoint": p95, ... }` for one run — and writes
// the merged latency-budgets.json block for `${profile}-${rows}` under <machineClass>.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [machineClass, profile, rows] = process.argv.slice(2);
if (!machineClass || !profile || !rows) {
  console.error("usage: node data/calibrate.mjs <machineClass> <profile> <rows>");
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const budgetsPath = join(here, "..", "budgets", "latency-budgets.json");

const runs = readdirSync(resultsDir)
  .filter((name) => name.startsWith("baseline-") && name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(join(resultsDir, name), "utf8")));

if (runs.length === 0) {
  console.error(`no baseline-*.json runs found in ${resultsDir}`);
  process.exit(1);
}

// 1.5x the worst p95 per endpoint across the baselines.
const worst = {};
for (const run of runs) {
  for (const [endpoint, p95] of Object.entries(run)) {
    worst[endpoint] = Math.max(worst[endpoint] ?? 0, p95);
  }
}
const budget = Object.fromEntries(
  Object.entries(worst).map(([endpoint, p95]) => [endpoint, { p95: Math.ceil(p95 * 1.5) }]),
);

const budgets = JSON.parse(readFileSync(budgetsPath, "utf8"));
budgets[machineClass] = budgets[machineClass] ?? {};
budgets[machineClass][`${profile}-${rows}`] = budget;
writeFileSync(budgetsPath, JSON.stringify(budgets, null, 2) + "\n");

console.log(`calibrated ${machineClass}/${profile}-${rows} from ${runs.length} runs`);
console.log(JSON.stringify(budget, null, 2));

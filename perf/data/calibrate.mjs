#!/usr/bin/env node
// Turn three report-only baseline runs into enforced p95 budgets: the enforced value is 1.5x the
// worst p95 observed, a regression tripwire with headroom rather than a user-facing SLO.
//
// This file is the thin CLI: it reads the operator's baseline files and writes the budget file.
// The arithmetic lives in lib/calibrate.js and is unit-tested there; only the filesystem glue is
// here.
//
//   node data/calibrate.mjs <machineClass> <profile> <rows>
//
// Reads perf/results/baseline-*.json — each `{ "endpoint": p95, ... }` for one run — and writes
// the merged latency-budgets.json block for `${profile}-${rows}` under <machineClass>.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeBudgets, mergeBudget } from "../lib/calibrate.js";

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

// The arithmetic lives in lib/calibrate.js and is unit-tested there.
const budget = computeBudgets(runs);

const budgets = JSON.parse(readFileSync(budgetsPath, "utf8"));
writeFileSync(budgetsPath, JSON.stringify(mergeBudget(budgets, machineClass, profile, rows, budget), null, 2) + "\n");

console.log(`calibrated ${machineClass}/${profile}-${rows} from ${runs.length} runs`);
console.log(JSON.stringify(budget, null, 2));

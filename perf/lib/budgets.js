// Pure latency-budget logic. No `k6/...` import: the budget file's rules (what is calibrated,
// what may be enforced) are unit-tested with plain Node before any run spends the team's CI
// minutes. See budgets/latency-budgets.json and docs/perf/k6-load-testing.md.

/**
 * Validate the budget file. Every entry is `{ p95: number }` in milliseconds and must be a
 * non-negative number — a negative or missing p95 would be a tripwire that can never fire, and
 * trusting it silently is worse than refusing to start.
 */
export function parseBudgets(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("A latency budget file must be an object of machine classes");
  }

  for (const [machineClass, sizes] of Object.entries(raw)) {
    if (sizes === null || typeof sizes !== "object") {
      throw new Error(`Budget class ${machineClass} must map profile sizes to scenarios`);
    }
    for (const [size, scenarios] of Object.entries(sizes)) {
      if (scenarios === null || typeof scenarios !== "object") {
        throw new Error(`Budget ${machineClass}/${size} must map scenarios to budgets`);
      }
      for (const [scenario, entry] of Object.entries(scenarios)) {
        const p95 = entry?.p95;
        if (typeof p95 !== "number" || !Number.isFinite(p95) || p95 < 0) {
          throw new Error(
            `Budget ${machineClass}/${size}/${scenario} needs a non-negative p95, got ${String(p95)}`,
          );
        }
      }
    }
  }

  return raw;
}

/**
 * The p95 budget for one scenario of one run shape, or `null` when that machine class and
 * profile size were never calibrated. `null` is meaningful: it says "report this run, do not
 * fail it" — which is exactly what an uncalibrated runner must do.
 */
export function resolveBudget(budgets, machineClass, profile, rows, scenario) {
  const size = `${profile}-${rows}`;
  return budgets?.[machineClass]?.[size]?.[scenario]?.p95 ?? null;
}

/**
 * Whether a run should fail on its latency budget. Two independent conditions: the operator
 * asked for enforcement, and a budget actually exists. An enforced run on an uncalibrated
 * machine class would compare against a number nobody measured.
 */
export function shouldEnforce({ enforceFlag, budget }) {
  return enforceFlag === "true" && typeof budget === "number";
}

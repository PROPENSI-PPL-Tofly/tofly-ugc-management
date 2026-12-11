// Pure budget arithmetic behind data/calibrate.mjs. Extracted so the rule — the enforced p95 is
// 1.5x the worst a baseline run ever showed, a regression tripwire with headroom — is unit-tested
// rather than living only inside a filesystem script.

/**
 * Turn report-only baseline runs into enforced p95 budgets. Each run is `{ endpoint: p95 }`; the
 * budget per endpoint is 1.5x its worst p95 across the runs, rounded up to a whole millisecond.
 * Needs at least one run: a budget from no measurement is a guess.
 */
export function computeBudgets(runs) {
  if (!Array.isArray(runs) || runs.length === 0) {
    throw new Error("a budget needs at least one baseline run");
  }

  const worst = {};
  for (const run of runs) {
    for (const [endpoint, p95] of Object.entries(run)) {
      worst[endpoint] = Math.max(worst[endpoint] ?? 0, p95);
    }
  }

  return Object.fromEntries(
    Object.entries(worst).map(([endpoint, p95]) => [endpoint, { p95: Math.ceil(p95 * 1.5) }]),
  );
}

/**
 * Put one budget under its machine class and `${profile}-${rows}` without disturbing any other
 * class or size. Returns a new object; the caller's budget file is not mutated here (the script
 * owns the write).
 */
export function mergeBudget(budgets, machineClass, profile, rows, budget) {
  return {
    ...budgets,
    [machineClass]: {
      ...(budgets[machineClass] ?? {}),
      [`${profile}-${rows}`]: budget,
    },
  };
}

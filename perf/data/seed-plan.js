// Pure plan for the perf dataset. No `k6/...` import: *what* the seeded data must contain for a
// run to measure anything (invoices in every range window, contents in every chart status) is
// unit-tested with plain Node. Seeding itself is driven from this plan through the app's own
// seed, so the rows match the schema instead of a hand-copied INSERT drifting from it.

/** The statuses the Ketepatan Pengiriman chart counts. */
export const CONTENT_STATUSES = ["pending", "done", "overdue"];

/** Whether a month offset (0 = this month, counting back) falls inside a `range`-month window. */
export function inWindow(monthOffset, range) {
  return monthOffset >= 0 && monthOffset < range;
}

/**
 * A deterministic dataset plan. Invoices are spread over `invoicesPerCreator` months so the 3,
 * 6 and 12-month dashboard ranges each see real data; contents cycle through every status the
 * chart counts. The ids are `perf-` prefixed so a run's rows are recognisable and disposable.
 */
export function seedPlan({
  creators = 4,
  invoicesPerCreator = 12,
  contentsPerCreator = 6,
} = {}) {
  const invoices = [];
  const contents = [];

  for (let c = 0; c < creators; c += 1) {
    const creatorRef = `perf-creator-${c}`;

    for (let i = 0; i < invoicesPerCreator; i += 1) {
      invoices.push({
        id: `perf-inv-${c}-${i}`,
        creatorRef,
        monthOffset: i,
        status: ["paid", "finalized", "running", "cancelled"][i % 4],
        amount: 100000 * (i + 1),
      });
    }

    for (let j = 0; j < contentsPerCreator; j += 1) {
      contents.push({
        id: `perf-content-${c}-${j}`,
        creatorRef,
        status: CONTENT_STATUSES[j % CONTENT_STATUSES.length],
      });
    }
  }

  return { invoices, contents };
}

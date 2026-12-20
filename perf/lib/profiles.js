// Pure planning logic for the k6 profiles. No `k6/...` import is allowed in this file so the
// suite's arithmetic is unit-testable with plain Node (npm test) and a new flow is one entry in
// FLOW_MIX rather than a new branch in every scenario.

/**
 * How one profile's traffic is shared between the flows. The shares are a probability
 * distribution over requests, so they sum to exactly 1 (mixSum()).
 */
export const FLOW_MIX = {
  dashboard_admin: 0.3,
  dashboard_creator: 0.15,
  invoice_list: 0.2,
  content_list: 0.2,
  calendar_burst: 0.1,
  bulk_export: 0.05,
};

/**
 * Peak virtual users each profile may spend in total across all flows. `smoke` is one VU per
 * flow (6), because a smoke run walks every endpoint once before any real ramp.
 */
export const PROFILE_TOTAL_VUS = {
  smoke: 6,
  load: 40,
  stress: 120,
  spike: 160,
  soak: 20,
};

const FLOW_NAMES = Object.keys(FLOW_MIX).sort().join();

/** Sum of the mix; must be 1 for the shares to be a distribution. */
export function mixSum(mix = FLOW_MIX) {
  return Object.values(mix).reduce((sum, share) => sum + share, 0);
}

/**
 * Partition `totalVUs` between the flows so the integer shares add up to exactly `totalVUs`
 * (never a rounded-over count that would silently raise the test's VU ceiling) and every flow
 * keeps at least one VU. Every flow gets a floor of 1; the rest is distributed by the mix with
 * the largest-remainder method, which breaks ties in the mix's own order.
 */
export function vuShares(totalVUs, mix = FLOW_MIX) {
  if (!Number.isInteger(totalVUs) || totalVUs <= 0) {
    throw new Error(`A profile needs a positive whole number of VUs, got ${totalVUs}`);
  }
  const flows = Object.keys(mix);
  if (flows.slice().sort().join() !== FLOW_NAMES) {
    throw new Error("A mix must name the same flows as the suite's mix");
  }
  if (Math.abs(mixSum(mix) - 1) > 1e-9) {
    throw new Error("A mix must sum to exactly 1 to be a distribution");
  }
  if (totalVUs < flows.length) {
    throw new Error(
      `${totalVUs} VUs cannot give every one of the ${flows.length} flows at least one`,
    );
  }

  const shares = Object.fromEntries(flows.map((flow) => [flow, 1]));
  const remaining = totalVUs - flows.length;

  const raw = flows.map((flow) => ({ flow, value: mix[flow] * remaining }));
  let assigned = 0;
  for (const entry of raw) {
    const floor = Math.floor(entry.value);
    shares[entry.flow] += floor;
    assigned += floor;
  }

  let left = remaining - assigned;
  const byRemainder = raw
    .map((entry) => ({ flow: entry.flow, rem: entry.value - Math.floor(entry.value) }))
    .sort((a, b) => b.rem - a.rem);
  for (const entry of byRemainder) {
    if (left <= 0) break;
    shares[entry.flow] += 1;
    left -= 1;
  }

  return shares;
}

/** How many pages a seeded row total fills at the list's page size. */
export function totalPages(rowCount, pageSize = 20) {
  return Math.max(0, Math.ceil(rowCount / pageSize));
}

/** A page 90% of the way down the list — the deep-offset read every log list has to survive. */
export function deepPage(pages) {
  return Math.max(1, Math.floor(pages * 0.9));
}

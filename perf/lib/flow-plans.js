// Pure request plans for every flow the suite runs. No `k6/...` import: *what* a flow asks for
// (which ranges, how many ids, which probe) is unit-tested with plain Node. The k6 files under
// flows/ and scenarios/ are thin adapters that walk these plans, so a new surface is one plan
// entry here and one thin flow file.

import { requestDescriptor } from "./request-plan.js";

/** What the BDD flow must see: the six KPI names, and the field a zero denominator omits. */
export const BDD_EXPECTATIONS = {
  kpis: [
    "totalSpending",
    "unpaidAmount",
    "totalViews",
    "costPer1000Views",
    "onTimeRate",
    "engagementRate",
  ],
  nullAllowed: ["previous", "value"],
};

/** The admin dashboard at every range the UI offers. */
export function dashboardAdminPlan(base) {
  return [3, 6, 12].map((range) => ({
    ...requestDescriptor({
      base,
      method: "GET",
      path: "/admin/dashboard",
      flow: "dashboard_admin",
      endpoint: "admin_dashboard",
      query: { range },
    }),
    expect: { kind: "dashboard" },
  }));
}

/** The creator's own dashboard. */
export function dashboardCreatorPlan(base) {
  return [
    {
      ...requestDescriptor({
        base,
        method: "GET",
        path: "/me/dashboard",
        flow: "dashboard_creator",
        endpoint: "creator_dashboard",
      }),
      expect: { kind: "dashboard" },
    },
  ];
}

/** One bulk export per id count, so 10/25/50-id recaps are each measured. */
export function bulkExportPlan(base, idCounts = [10, 25, 50]) {
  return idCounts.map((count) => ({
    ...requestDescriptor({
      base,
      method: "POST",
      path: "/invoices/bulk-export",
      flow: "bulk_export",
      endpoint: "bulk_export",
    }),
    body: JSON.stringify({
      invoiceIds: Array.from({ length: count }, (_, i) => `perf-inv-0-${i}`),
    }),
    expect: { kind: "export", idCount: count },
  }));
}

/** One page fetch per page the calendar opens — the ~19 parallel reads the frontend makes. */
export function calendarBurstPlan(base, pages = 19) {
  return Array.from({ length: pages }, (_, i) =>
    requestDescriptor({
      base,
      method: "GET",
      path: "/contents",
      flow: "calendar_burst",
      endpoint: "content_list",
      query: { page: i + 1, pageSize: 20 },
    }),
  );
}

/**
 * The security-adjacent probes: an unauthenticated read that must fail closed, and an oversized
 * export whose limit must hold under concurrency. Both are correctness-under-load, not speed.
 */
export function resiliencePlan(base) {
  return [
    {
      ...requestDescriptor({
        base,
        method: "GET",
        path: "/admin/dashboard",
        flow: "resilience",
        endpoint: "admin_dashboard",
        query: { range: 3 },
      }),
      auth: false,
      expect: { status: [401, 403] },
    },
    {
      ...requestDescriptor({
        base,
        method: "POST",
        path: "/invoices/bulk-export",
        flow: "resilience",
        endpoint: "bulk_export",
      }),
      body: JSON.stringify({
        invoiceIds: Array.from({ length: 51 }, (_, i) => `perf-inv-0-${i}`),
      }),
      expect: { status: [422] },
    },
  ];
}

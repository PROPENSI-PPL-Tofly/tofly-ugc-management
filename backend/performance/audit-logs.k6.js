// Grafana k6 load test of "Log Aktivitas" (PBI-23, SCRUM-296): GET /audit-logs and
// GET /audit-logs/filter-options under concurrent Super Admin use, against the deterministic data
// of seed-audit-logs.sql. Every response is parsed and checked against what that seed must give,
// so the run measures correctness under load as well as speed. See
// docs/perf/audit-logs-load-testing.md.
//
// Four scenarios, each a ramping-vus executor whose stages are a share of one total. At every stage
// boundary the shares add up to exactly the profile's total, so the whole test never runs more than
// MAX_VUS (30 in `full`) virtual users at once, not 30 per scenario.
//
// Environment:
//   BASE_URL       backend root, e.g. http://127.0.0.1:3101
//   SESSIONS_FILE  JSON from create-load-test-sessions.mjs (kept out of the repo and the reports)
//   SEED_ROWS, SEED_CREATORS  what the seed was run with (the expected totals come from them)
//   PROFILE        full (stress ramp to 30 VUs) | pr (light gate, 5 VUs)
//   ENFORCE_PERF   "true" adds the p95 latency budgets of latency-budgets.json for BUDGET_ENV
//                  (local | github-actions); otherwise latency is reported only. Behaviour and
//                  HTTP-failure thresholds are always enforced.
//   THINK_TIME     seconds between a VU's requests (0.5)
//   REPORT_DIR, REPORT_LABEL, K6_VERSION, GIT_SHA, TEST_ENV, DB_POOL  report metadata

import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { md5 } from 'k6/crypto';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';

// ---------------------------------------------------------------- configuration

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3101').replace(/\/$/, '');
const SEED_ROWS = Number(__ENV.SEED_ROWS || 100000);
const SEED_CREATORS = Number(__ENV.SEED_CREATORS || 2000);
const PROFILE = __ENV.PROFILE || 'full';
const ENFORCE_PERF = __ENV.ENFORCE_PERF === 'true';
const THINK_TIME = Number(__ENV.THINK_TIME || 0.5);
const PAGE_SIZE = 20; // AUDIT_LOG_PAGE_SIZE
const TOTAL_PAGES = Math.max(1, Math.ceil(SEED_ROWS / PAGE_SIZE));
// Scenario C: 90% of the way down the unfiltered log, an OFFSET of ~0.9 x SEED_ROWS.
const DEEP_PAGE = Number(
  __ENV.DEEP_PAGE || Math.max(1, Math.floor(TOTAL_PAGES * 0.9)),
);

// Share of the virtual users each scenario gets (sums to 1).
const MIX = {
  list_first_page: 0.3,
  list_filtered: 0.35,
  list_deep_page: 0.15,
  filter_options: 0.2,
};
const ENDPOINTS = Object.keys(MIX);

// Total VUs over time. `full` is a deliberate stress ramp, not observed traffic.
const PROFILES = {
  full: [
    { duration: '30s', target: 3 },
    { duration: '45s', target: 10 },
    { duration: '45s', target: 20 },
    { duration: '45s', target: 30 },
    { duration: '2m', target: 30 },
    { duration: '15s', target: 0 },
  ],
  pr: [
    { duration: '15s', target: 2 },
    { duration: '30s', target: 5 },
    { duration: '30s', target: 5 },
    { duration: '10s', target: 0 },
  ],
};
if (!PROFILES[PROFILE])
  throw new Error(`PROFILE must be one of ${Object.keys(PROFILES)}`);
const STAGES = PROFILES[PROFILE];
const MAX_VUS = Math.max(...STAGES.map((s) => s.target));

/** Largest-remainder split of `total` VUs by MIX, so the parts always add up to `total`. */
export function splitVus(total) {
  const exact = ENDPOINTS.map((e) => total * MIX[e]);
  const parts = exact.map(Math.floor);
  const order = ENDPOINTS.map((_, i) => i).sort(
    (a, b) => exact[b] - parts[b] - (exact[a] - parts[a]) || a - b,
  );
  const missing = total - parts.reduce((x, y) => x + y, 0);
  for (let k = 0; k < missing; k++) parts[order[k]]++;
  return Object.fromEntries(ENDPOINTS.map((e, i) => [e, parts[i]]));
}

// ---------------------------------------------------------------- what the seed wrote

/** md5(text)::uuid, as the seed makes its ids. */
function seedUuid(text) {
  const h = md5(text, 'hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const pad = (n, width) => String(n).padStart(width, '0');

// src/audit/audit-actions.ts: action -> category.
const ACTION_CATEGORY = {
  admin_added: 'akses_admin',
  admin_changed: 'akses_admin',
  admin_deactivated: 'akses_admin',
  admin_reactivated: 'akses_admin',
  creator_added: 'creator_kontrak',
  creator_changed: 'creator_kontrak',
  contract_extended: 'creator_kontrak',
  period_changed: 'creator_kontrak',
  period_deleted: 'creator_kontrak',
  contract_ended_early: 'creator_kontrak',
  manual_performance_saved: 'creator_kontrak',
  invoice_finalized: 'invoice_pembayaran',
  invoice_line_corrected: 'invoice_pembayaran',
  invoice_adjustment_updated: 'invoice_pembayaran',
  invoice_adjustment_deleted: 'invoice_pembayaran',
  invoice_acknowledged: 'invoice_pembayaran',
  payment_proof_uploaded: 'invoice_pembayaran',
  payment_confirmed: 'invoice_pembayaran',
  invoice_cancelled: 'invoice_pembayaran',
  rate_formula_changed: 'pengaturan',
  buffer_changed: 'pengaturan',
};

const adminId = (k) => seedUuid(`tofly-perf-actor-${k}`);
const adminName = (k) => `Perf Admin ${pad(k, 2)}`;
const creatorId = (c) => seedUuid(`tofly-perf-creator-${c}`);
const creatorUserId = (c) => seedUuid(`tofly-perf-creator-user-${c}`);
const creatorName = (c) => `Perf Creator ${pad(c, 4)}`;

// Built once per VU (init context), then only looked up.
const EXPECTED_ACTORS = new Map();
for (let k = 1; k <= 40; k++) EXPECTED_ACTORS.set(adminId(k), adminName(k));
for (let c = 1; c <= 10; c++)
  EXPECTED_ACTORS.set(creatorUserId(c), creatorName(c));
const EXPECTED_CREATORS = new Map();
for (let c = 1; c <= SEED_CREATORS; c++)
  EXPECTED_CREATORS.set(creatorId(c), creatorName(c));

// Totals that follow from the seed's cycle of 20 actions and 50 actor slots (exact when SEED_ROWS
// is a multiple of 1000); undefined means only the per-row rules are checked.
const exactCycles = SEED_ROWS % 1000 === 0;
const perAction = exactCycles ? SEED_ROWS / 20 : undefined;

// WIB day bounds, as OccurredBetween reads `from` and `to`.
const dayStart = (day) => new Date(`${day}T00:00:00+07:00`).getTime();
const between = (from, to) => (row) => {
  const at = Date.parse(row.occurredAt);
  return at >= dayStart(from) && at < dayStart(to) + 86400000;
};

// Scenario B: each iteration takes the next case. `expect` is checked against every row.
const FILTER_CASES = [
  {
    name: 'category',
    query: { category: 'akses_admin' },
    expect: (r) => r.category === 'akses_admin',
    total: exactCycles ? perAction * 4 : undefined,
  },
  {
    name: 'action',
    query: { action: 'invoice_finalized' },
    expect: (r) => r.action === 'invoice_finalized',
    total: perAction,
  },
  {
    name: 'category_action',
    query: {
      category: 'creator_kontrak,invoice_pembayaran',
      action: 'payment_confirmed,contract_extended',
    },
    expect: (r) =>
      ['payment_confirmed', 'contract_extended'].includes(r.action),
    total: exactCycles ? perAction * 2 : undefined,
  },
  {
    name: 'actor_admin',
    query: { actor: adminId(5) },
    expect: (r) => r.actor.name === adminName(5) && r.actor.role === 'admin',
  },
  {
    name: 'actor_renamed',
    query: { actor: adminId(1) },
    expect: (r) =>
      ['Perf Admin 01', 'Perf Admin 01 Lama'].includes(r.actor.name) &&
      r.actor.role === 'super_admin',
  },
  {
    name: 'actor_sistem',
    query: { actor: 'system' },
    expect: (r) => r.actor.name === 'Sistem' && r.actor.role === 'system',
    total: exactCycles ? SEED_ROWS / 10 : undefined,
  },
  {
    name: 'creator',
    query: { creator: creatorId(42) },
    expect: (r) =>
      r.creator?.id === creatorId(42) && r.creator.name === creatorName(42),
  },
  {
    name: 'creators_category',
    query: {
      creator: `${creatorId(7)},${creatorId(8)}`,
      category: 'invoice_pembayaran',
    },
    expect: (r) =>
      [creatorId(7), creatorId(8)].includes(r.creator?.id) &&
      r.category === 'invoice_pembayaran',
  },
  {
    name: 'date_range',
    query: { from: '2026-03-01', to: '2026-03-31' },
    expect: between('2026-03-01', '2026-03-31'),
  },
  {
    // Creator 0003 acts on its own invoice_finalized entries (seed: creator actor = i % 10 + 1).
    name: 'all_five',
    query: {
      from: '2025-06-01',
      to: '2025-12-31',
      actor: `${creatorUserId(3)},system`,
      category: 'creator_kontrak,invoice_pembayaran',
      action: 'invoice_finalized,creator_changed,period_changed',
      creator: `${creatorId(3)},${creatorId(13)}`,
    },
    expect: (r) =>
      between('2025-06-01', '2025-12-31')(r) &&
      ['Perf Creator 0003', 'Sistem'].includes(r.actor.name) &&
      ['invoice_finalized', 'creator_changed', 'period_changed'].includes(
        r.action,
      ) &&
      [creatorId(3), creatorId(13)].includes(r.creator?.id),
  },
];

// ---------------------------------------------------------------- metrics

const latency = {};
const requests = {};
for (const e of ENDPOINTS) {
  latency[e] = new Trend(`latency_${e}`, true);
  requests[e] = new Counter(`requests_${e}`);
}
const caseLatency = {};
for (const c of FILTER_CASES)
  caseLatency[c.name] = new Trend(`latency_case_${c.name}`, true);

// ---------------------------------------------------------------- options

// Budgets are per machine class (BUDGET_ENV): a p95 calibrated on one machine says nothing about
// another, so a GitHub runner is never held to a laptop's numbers.
const BUDGET_ENV = __ENV.BUDGET_ENV || 'local';

function loadBudgets() {
  if (!ENFORCE_PERF) return null;
  const all = JSON.parse(open('./latency-budgets.json'));
  const key = `${PROFILE}-${SEED_ROWS}`;
  const budget = all[BUDGET_ENV] && all[BUDGET_ENV][key];
  if (!budget) {
    // Never fall back to report-only silently when enforcement was asked for.
    throw new Error(
      `ENFORCE_PERF=true but latency-budgets.json has no ${BUDGET_ENV} budget for ${key}: ` +
        'calibrate one from repeated report-only runs first',
    );
  }
  return budget;
}
const BUDGETS = loadBudgets();

const thresholds = {};
for (const e of ENDPOINTS) {
  // Always: a wrong answer is a failure at any load, and HTTP errors stay (near) zero.
  thresholds[`checks{endpoint:${e}}`] = ['rate==1'];
  thresholds[`http_req_failed{endpoint:${e}}`] = [
    PROFILE === 'pr' ? 'rate==0' : 'rate<0.01',
  ];
  if (BUDGETS) thresholds[`latency_${e}`] = [`p(95)<${BUDGETS[e].p95}`];
}

const scenarios = {};
for (const e of ENDPOINTS) {
  scenarios[e] = {
    executor: 'ramping-vus',
    exec: e,
    startVUs: 0,
    stages: STAGES.map((s) => ({
      duration: s.duration,
      target: splitVus(s.target)[e],
    })),
    gracefulRampDown: '10s',
    gracefulStop: '15s',
    tags: { endpoint: e },
  };
}

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: [
    'avg',
    'min',
    'med',
    'p(90)',
    'p(95)',
    'p(99)',
    'max',
    'count',
  ],
};

// ---------------------------------------------------------------- sessions

// Read in the init context and never returned from setup(), so no cookie reaches the summary.
const SESSIONS = JSON.parse(open(__ENV.SESSIONS_FILE));
const COOKIE = SESSIONS.cookieName;

function sessionParams(id, extra = {}) {
  return {
    cookies: { [COOKIE]: { value: id, replace: true } },
    timeout: '30s',
    ...extra,
  };
}

// Each VU signs in with a session of its own (ids 1..MAX_VUS across all scenarios).
function mySession() {
  return SESSIONS.superAdmin[
    (exec.vu.idInTest - 1) % SESSIONS.superAdmin.length
  ];
}

// ---------------------------------------------------------------- setup: prove the real auth path

export function setup() {
  if (SESSIONS.superAdmin.length < MAX_VUS) {
    fail(
      `${SESSIONS.superAdmin.length} sessions for ${MAX_VUS} VUs: each VU needs its own`,
    );
  }
  const probe = { tags: { endpoint: 'setup' } };

  const health = http.get(`${BASE_URL}/health`, probe);
  if (health.status !== 200) fail(`backend not healthy: HTTP ${health.status}`);

  // No session: 401. A 200 here would mean DEV_AUTH_ENABLED is on and the test is not measuring
  // the session and whitelist checks.
  const anonymous = http.get(`${BASE_URL}/audit-logs`, {
    ...probe,
    responseCallback: http.expectedStatuses(401),
  });
  if (anonymous.status !== 401) {
    fail(
      `no-session request answered ${anonymous.status}, not 401: is DEV_AUTH_ENABLED on?`,
    );
  }

  // A real session of a plain Admin: 403, so SuperAdminGuard's whitelist role check is live.
  const admin = http.get(
    `${BASE_URL}/audit-logs`,
    sessionParams(SESSIONS.admin, {
      ...probe,
      responseCallback: http.expectedStatuses(403),
    }),
  );
  if (admin.status !== 403)
    fail(`plain Admin answered ${admin.status}, not 403`);

  // Every Super Admin session the VUs will use is valid.
  SESSIONS.superAdmin.slice(0, MAX_VUS).forEach((id, i) => {
    const res = http.get(
      `${BASE_URL}/audit-logs/filter-options`,
      sessionParams(id, probe),
    );
    if (res.status !== 200)
      fail(`Super Admin session ${i + 1} answered ${res.status}`);
  });

  return { startedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------- response rules

function json(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}

const isInt = (n) => Number.isInteger(n) && n >= 0;

/** Newest first; the larger id first within one moment (NEWEST_FIRST). */
function newestFirst(items) {
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1];
    const b = items[i];
    if (a.occurredAt < b.occurredAt) return false;
    if (a.occurredAt === b.occurredAt && a.id <= b.id) return false;
  }
  return true;
}

function wellFormedRow(r) {
  return (
    typeof r.id === 'string' &&
    typeof r.occurredAt === 'string' &&
    r.actor &&
    typeof r.actor.name === 'string' &&
    ACTION_CATEGORY[r.action] === r.category &&
    typeof r.targetLabel === 'string' &&
    // A creator is shown only when it exists, and then by its seeded name.
    (r.creator === null ||
      EXPECTED_CREATORS.get(r.creator.id) === r.creator.name)
  );
}

/** The list rules every GET /audit-logs answer must keep; `rule` and `total` are per request. */
function checkList(res, requestedPage, { rule = () => true, total } = {}) {
  const ok = check(res, { 'status is 200': (r) => r.status === 200 });
  if (!ok) return;
  const body = json(res);
  const shaped =
    body !== null &&
    Array.isArray(body.items) &&
    isInt(body.page) &&
    isInt(body.total) &&
    isInt(body.totalPages) &&
    body.pageSize === PAGE_SIZE;
  check(res, { 'list: expected shape, pageSize 20': () => shaped });
  if (!shaped) return;
  const { items, page, totalPages } = body;
  const lastPageSize = body.total - (totalPages - 1) * PAGE_SIZE;
  check(res, {
    'list: not cached (no-store)': (r) =>
      r.headers['Cache-Control'] === 'no-store',
    'list: at most 20 rows': () => items.length <= PAGE_SIZE,
    'list: totalPages = ceil(total / 20)': () =>
      totalPages === Math.max(1, Math.ceil(body.total / PAGE_SIZE)),
    'list: page is the one asked for, or the last': () =>
      page === Math.min(requestedPage, totalPages),
    'list: a full page unless it is the last': () =>
      body.total === 0
        ? items.length === 0
        : items.length === (page < totalPages ? PAGE_SIZE : lastPageSize),
    'list: newest first, id breaks ties': () => newestFirst(items),
    'list: rows well formed': () => items.every(wellFormedRow),
    'list: every row matches the filters': () => items.every(rule),
    'list: total as seeded': () => total === undefined || body.total === total,
  });
}

function query(params) {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
}

function record(endpoint, res) {
  latency[endpoint].add(res.timings.duration);
  requests[endpoint].add(1);
}

// ---------------------------------------------------------------- scenarios

/** A: the first page, as the page opens. */
export function list_first_page() {
  const res = http.get(
    `${BASE_URL}/audit-logs?page=1`,
    sessionParams(mySession(), {
      tags: { name: 'GET /audit-logs?page=1' },
    }),
  );
  record('list_first_page', res);
  checkList(res, 1, { total: SEED_ROWS });
  sleep(THINK_TIME);
}

/** B: one filter combination after another, page 1. */
export function list_filtered() {
  const c = FILTER_CASES[exec.scenario.iterationInTest % FILTER_CASES.length];
  const res = http.get(
    `${BASE_URL}/audit-logs?page=1&${query(c.query)}`,
    sessionParams(mySession(), {
      tags: { name: 'GET /audit-logs?<filters>', filter_case: c.name },
    }),
  );
  record('list_filtered', res);
  caseLatency[c.name].add(res.timings.duration);
  checkList(res, 1, { rule: c.expect, total: c.total });
  // Every case is chosen to match seeded rows, so "every row matches" is never vacuously true.
  check(res, {
    'filtered: the case matches some rows': (r) => (json(r)?.total ?? 0) > 0,
  });
  sleep(THINK_TIME);
}

/** C: a page deep in the unfiltered log, where OFFSET has the most rows to skip. */
export function list_deep_page() {
  const res = http.get(
    `${BASE_URL}/audit-logs?page=${DEEP_PAGE}`,
    sessionParams(mySession(), {
      tags: { name: 'GET /audit-logs?page=<deep>' },
    }),
  );
  record('list_deep_page', res);
  checkList(res, DEEP_PAGE, { total: SEED_ROWS });
  sleep(THINK_TIME);
}

/** D: who the Aktor and Creator filters offer. */
export function filter_options() {
  const res = http.get(
    `${BASE_URL}/audit-logs/filter-options`,
    sessionParams(mySession(), {
      tags: { name: 'GET /audit-logs/filter-options' },
    }),
  );
  record('filter_options', res);
  if (!check(res, { 'status is 200': (r) => r.status === 200 }))
    return sleep(THINK_TIME);
  const body = json(res);
  const shaped =
    body !== null && Array.isArray(body.actors) && Array.isArray(body.creators);
  check(res, { 'options: expected shape': () => shaped });
  if (!shaped) return sleep(THINK_TIME);
  const { actors, creators } = body;
  const people = actors.slice(0, -1);
  const last = actors[actors.length - 1];
  check(res, {
    'options: not cached (no-store)': (r) =>
      r.headers['Cache-Control'] === 'no-store',
    'options: "Sistem" last, once': () =>
      last &&
      last.value === 'system' &&
      last.label === 'Sistem' &&
      people.every((a) => a.value !== 'system'),
    'options: every seeded actor, by their newest name': () =>
      people.length === EXPECTED_ACTORS.size &&
      people.every((a) => EXPECTED_ACTORS.get(a.value) === a.label),
    'options: actors sorted by name': () =>
      people.every((a, i) => i === 0 || people[i - 1].label <= a.label),
    'options: every existing creator, none that is gone': () =>
      creators.length === EXPECTED_CREATORS.size &&
      creators.every((c) => EXPECTED_CREATORS.get(c.value) === c.label),
    'options: creators sorted by name': () =>
      creators.every((c, i) => i === 0 || creators[i - 1].label <= c.label),
  });
  sleep(THINK_TIME);
}

// ---------------------------------------------------------------- reports

function metric(data, name) {
  return data.metrics[name] ? data.metrics[name].values : undefined;
}

const ms = (v) => (v === undefined ? 'n/a' : v.toFixed(1));
const pct = (v) => (v === undefined ? 'n/a' : `${(v * 100).toFixed(2)}%`);

export function handleSummary(data) {
  const label = __ENV.REPORT_LABEL || `${PROFILE}-${SEED_ROWS}`;
  const dir = (__ENV.REPORT_DIR || 'performance/results').replace(/\/$/, '');
  const meta = {
    label,
    finishedAt: new Date().toISOString(),
    k6Version: __ENV.K6_VERSION || 'unknown',
    gitSha: __ENV.GIT_SHA || 'unknown',
    testEnvironment: __ENV.TEST_ENV || 'unknown',
    dbPool: __ENV.DB_POOL || 'unknown',
    dataset: { auditLogRows: SEED_ROWS, creators: SEED_CREATORS, actors: 50 },
    workload: {
      profile: PROFILE,
      maxTotalVus: MAX_VUS,
      stages: STAGES,
      mix: MIX,
      vusPerScenarioAtPeak: splitVus(MAX_VUS),
      thinkTimeSeconds: THINK_TIME,
      deepPage: DEEP_PAGE,
      latencyEnforced: ENFORCE_PERF,
    },
    testRunDurationMs: data.state.testRunDurationMs,
  };

  const rows = ENDPOINTS.map((e) => {
    const t = metric(data, `latency_${e}`) || {};
    const n = metric(data, `requests_${e}`) || {};
    const failed = metric(data, `http_req_failed{endpoint:${e}}`) || {};
    const checks = metric(data, `checks{endpoint:${e}}`) || {};
    return {
      endpoint: e,
      requests: n.count || 0,
      rps: n.rate,
      avg: t.avg,
      med: t.med,
      p95: t['p(95)'],
      p99: t['p(99)'],
      max: t.max,
      failedRate: failed.rate,
      checkRate: checks.rate,
    };
  });
  const cases = FILTER_CASES.map((c) => {
    const t = metric(data, `latency_case_${c.name}`) || {};
    return {
      case: c.name,
      requests: t.count || 0,
      avg: t.avg,
      p95: t['p(95)'],
      p99: t['p(99)'],
    };
  });
  const failedThresholds = Object.entries(data.metrics)
    .filter(
      ([, m]) => m.thresholds && Object.values(m.thresholds).some((t) => !t.ok),
    )
    .map(([name]) => name);

  const table = [
    '| Endpoint scenario | Requests | Req/s | Avg ms | Median ms | P95 ms | P99 ms | Max ms | HTTP failed | Checks passed |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...rows.map(
      (r) =>
        `| ${r.endpoint} | ${r.requests} | ${r.rps === undefined ? 'n/a' : r.rps.toFixed(2)} | ` +
        `${ms(r.avg)} | ${ms(r.med)} | ${ms(r.p95)} | ${ms(r.p99)} | ${ms(r.max)} | ` +
        `${pct(r.failedRate)} | ${pct(r.checkRate)} |`,
    ),
  ].join('\n');
  const caseTable = [
    '| Filter case (scenario B) | Requests | Avg ms | P95 ms | P99 ms |',
    '|---|---:|---:|---:|---:|',
    ...cases.map(
      (c) =>
        `| ${c.case} | ${c.requests} | ${ms(c.avg)} | ${ms(c.p95)} | ${ms(c.p99)} |`,
    ),
  ].join('\n');
  const total = metric(data, 'http_reqs') || {};
  const md = [
    `# k6 Log Aktivitas load test: ${label}`,
    '',
    `- Finished: ${meta.finishedAt}, run time ${(meta.testRunDurationMs / 1000).toFixed(0)} s`,
    `- k6 ${meta.k6Version}, commit ${meta.gitSha}, ${meta.testEnvironment}, Prisma pool ${meta.dbPool}`,
    `- Dataset: ${SEED_ROWS} audit_logs rows, ${SEED_CREATORS} creators, 50 actors + Sistem`,
    `- Workload: profile \`${PROFILE}\`, at most ${MAX_VUS} VUs in total ` +
      `(${JSON.stringify(meta.workload.vusPerScenarioAtPeak)} at peak), think time ${THINK_TIME}s, ` +
      `deep page ${DEEP_PAGE}`,
    `- Latency thresholds: ${ENFORCE_PERF ? `ENFORCED (latency-budgets.json, ${BUDGET_ENV})` : 'report only'}`,
    `- All requests (incl. setup probes): ${total.count || 0}, ${(total.rate || 0).toFixed(2)}/s`,
    `- Thresholds failed: ${failedThresholds.length ? failedThresholds.join(', ') : 'none'}`,
    '',
    table,
    '',
    caseTable,
    '',
  ].join('\n');

  return {
    stdout: `\n${md}\n`,
    [`${dir}/${label}.report.md`]: md,
    [`${dir}/${label}.summary.json`]: JSON.stringify(
      {
        meta,
        endpoints: rows,
        filterCases: cases,
        failedThresholds,
        k6: data.metrics,
      },
      null,
      2,
    ),
  };
}

# Testing Literature and Best-Practice Mapping

How this project's testing maps to the CPL 6 rubric's tool classes and to current literature.
Each row names the tool we use, the artifact that proves it, and the published practice it
follows — so the claim "we follow best practice" rests on a source, not an assertion.

| Rubric tool class | Our implementation | Evidence in this repo | Literature / practice source |
|---|---|---|---|
| **Stress / Load Testing** | Grafana **k6**: open-model `constant-arrival-rate` for load/soak, `ramping-arrival-rate` for stress/spike | `perf/scenarios/*`, `perf/lib/scenario-config.js` | Grafana k6 docs — arrival-rate executors; avoid coordinated omission (open vs closed models) |
| **Load-test correctness** | Every response checked against a contract, not just status | `perf/lib/checks.js`, `perf/flows/client.js` | "A test that asserts only 200 measures nothing"; contract testing practice |
| **Regression budgets** | p95 budgets = 1.5× worst baseline, enforced only once calibrated | `perf/budgets/latency-budgets.json`, `perf/lib/budgets.js`, `perf/data/calibrate.mjs` | Google SRE Workbook — SLIs/SLOs and error budgets; latency budgets as regression tripwires |
| **BDD** | **k6chaijs** `describe/it` over the dashboard contract | `perf/scenarios/bdd.js`, `BDD_EXPECTATIONS` in `perf/lib/flow-plans.js` | BDD (Cucumber/Behave/Serenity): specification in business language |
| **Penetration / Security testing** | ZAP baseline on every push (existing) + k6 resilience probes (authz fail-closed, limit-abuse under concurrency) | `.github/workflows/zap.yml`, `perf/scenarios/resilience.js` | OWASP WSTG (authz, business-logic limits); NIST SP 800-115 |
| **SAST** | SonarCloud on backend + frontend | `.github/workflows/backend.yml`, `frontend.yml` | Static analysis in CI (GitLab SAST analogue) |
| **Dependency scanning** | `npm audit --production` gate | `.github/workflows/dependency-scan.yml` | Dependency scanning (GitLab analogue); OWASP A06 |
| **Performance efficiency** | Profiling + k6 before/after on the `jakartaDay` hot path | `docs/perf/profiling-notes.md`, `docs/perf/k6-load-testing.md` | ISO/IEC 25010 performance efficiency; measure-before-you-change |
| **Mutation testing** | Stryker (existing) | `backend/package.json` (`test:mutation`) | Test *quality*, not just coverage |

## Correlating practice with project data

The rubric asks that a "follows best practice" claim correlate positively with project data. Two
concrete correlations this suite produces:

1. **Open model → honest latency.** Because load/soak hold the arrival rate fixed, the
   before/after table in `k6-load-testing.md` can attribute a p95 change to code, not to traffic
   shape. A closed model would have let a slower server hide its own regression.
2. **Regression budgets → caught drift.** A p95 budget derived from measured baselines (not a
   guessed SLO) is what turns "the dashboard feels slower" into a failed CI check naming the
   endpoint. The 1.5× headroom keeps it a tripwire, not noise.

## Where the numbers come from

- The `jakartaDay` optimisation figures (89.6% CPU, 574→27,977 ops/s) are from real CPU profiling
  and micro-benchmarks recorded in `docs/perf/profiling-notes.md`.
- The k6 p95/throughput/error tables are produced by the runs themselves (`perf/results/`) and are
  the source of any latency claim — this document makes no latency claim a run has not produced.

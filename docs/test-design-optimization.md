# Optimizing test design: Input Space Partitioning and graph coverage on my backend code

Branch `improvement/test-design-optimization`, based on `origin/staging` at `94a12376` (5 Dec 2026). Author:
EvelynOct. Only `[TEST]` and `[DOCS]` commits; no source file changes.

This builds on `docs/tdd-analysis.md` (PR #311, branch `improvement/tdd-analysis`, not merged yet). That document
measured my TDD history and used **mutation testing** (Stryker) to find gaps that 100% coverage left. This one does
not redo it. It looks at **how I chose test cases**, and applies two test design methods from Ammann & Offutt to my
own backend functions: **Input Space Partitioning** (section 3) and **Control Flow Graph** coverage (section 4).
Stryker is used here only to measure what each method adds.

Every number comes from a command shown in this document, run on 8 Dec 2026.

### Two measurement bases

#311 is **not merged yet**, so `staging` does not have its 21 test cases. Every result is therefore measured twice:

- **`staging`**: this branch's base, `94a12376`, with and without my two `[TEST]` commits.
- **`staging` + #311**: a throwaway worktree with `origin/improvement/tdd-analysis` merged on top of this branch (a
  clean merge; #311 changes only spec files and its doc), with my two spec files taken out and then put back.

```bash
git worktree add --detach ../td311 HEAD && cd ../td311 && git merge --no-edit origin/improvement/tdd-analysis
# staging + #311: move rate-formula.isp.spec.ts and audit-log-query.paths.spec.ts out, run Stryker, move them back
# staging + #311 + mine: run Stryker again
```

All four Stryker runs mutate the same two files, so mutant ids match between them. The worktree was deleted after.

## In short

|                                                                   | `staging`   | `staging` + my tests | `staging` + #311 | `staging` + #311 + my tests |
| ----------------------------------------------------------------- | ----------- | -------------------- | ---------------- | --------------------------- |
| **ISP**: Base Choice tests for a platform's tiers (18 required)   | 10          | **18**               | 12               | **18**                      |
| Stryker on `rate-formula.ts`, mutants killed (of 205)             | 195         | **197**              | 197              | 197                         |
| Stryker's score, `rate-formula.ts`                                | 95.12%      | 96.59%¹              | 96.59%¹          | 96.10%                      |
| **CFG**: feasible edge pairs of `checkAuditLogQuery` covered (37) | 35          | **37**               | 35               | **37**                      |
| Stryker on `audit-log-query.ts`, killed (of 60)                   | 45 (75.00%) | 45 (75.00%)          | 58 (96.67%)      | 58 (96.67%)                 |
| New tests that failed on the current code                         | –           | 0                    | –                | 0                           |

¹ One static mutant (line 56, `new Intl.NumberFormat('id-ID', {})`) timed out in these two runs and survived in the
other two. No test kills it: it is built once when the module loads and never takes effect. Counted as a survivor,
both scores are 96.10%, the same as the last column. The kill counts are the honest comparison.

- **ISP derived up front the tests a single example per rule had missed.** On `staging` they kill the two mutants
  that swap `every` and `some` (195 → 197). #311's `70da9a2c` kills the same two, found afterwards from Stryker, so on
  top of #311 Base Choice kills nothing new. What it adds there is coverage of its own criterion: 12 → 18 required
  tests, for the "beside a valid tier" cases of the other rules.
- **The 75% on `staging` is 13 blank messages and 2 equivalent mutants** (section 4). #311's `2a64c5d6` kills all 13
  messages, so with #311 the file is at 96.67% and only the 2 equivalent mutants are left.
- **Graph coverage found a gap that neither base closes**: with or without #311, no test reads an action filter
  without a category and a creator filter (35 of 37 edge pairs). My one test closes it in both. It kills no mutant,
  because no Stryker operator models "a filter is dropped when another is absent". The two methods measure different
  things.

## 1. My previous approach, and what was wrong with it

### How I chose test cases

I wrote tests **by example, one example per rule**, test-first (RED → GREEN, measured in #311 section 2). I did think
about the input space: `rate-formula.spec.ts` starts with a comment that lists a partition for each field:

```text
//   tiers: not a list | none | not whole numbers | ≤ 0 | > max | duplicate | bonus not rising
//          | unsorted but valid | sorted | many
```

But I then tested **each block once, on its own**. In Ammann & Offutt's terms that is close to _Each Choice
Coverage_, the weakest of their combination criteria, and I chose the other values of each test freely. For the tier
rules, I usually sent the faulty tier **alone**:

```bash
cd backend
sed -n 383,410p src/rate-formula/rate-formula.spec.ts | grep -cE "^\s+\['"      # 14: faulty tier sent alone
sed -n 417,460p src/rate-formula/rate-formula.spec.ts \
  | grep -cE "^\s+\['|it\('rejects two|it\('reports one"                        # 5: two tiers
```

Of the 19 faulty-tier cases, 14 send one tier, and the other 5 send two tiers that are either both valid on their own
(duplicate minimum, bonus not rising) or both faulty. **None puts a faulty tier beside a valid one.** With a single
tier, "every tier is whole" and "some tier is whole" give the same answer, so a test with one tier cannot tell them
apart. That is not bad luck; it follows from choosing one example per rule.

### The evidence: survivors are systematic, not random

| Source                                 | Code (whose)                                                                                                                   | Score with the tests as they were                    | What the survivors had in common                                                                                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #311, `docs/tdd-analysis.md` section 5 | `deadline-buffer`, `audit-logs`, `rate-formula`, `auth/email` (mine, 82–100% of the lines)                                     | 93.91% (832 / 886), at 100% line and branch coverage | 13 of 54 were refusal **messages** ("refuses with 400" proved a 400, not which filter was wrong); "every tier test used one tier", so `every`/`some` survived; the lock test checked call **order**, not content; no test issued an email's **first-ever** code |
| Refactoring case 1, PR #313            | `content-event-history.service.ts` (201 of 219 lines mine)                                                                     | 84.6% (137 / 162); 20 non-equivalent survivors       | Tests checked **that** a bad event was refused, never **what** the refusal said                                                                                                                                                                                 |
| Refactoring case 2, PR #314            | `manual-adjustment.ts` (mine) and a teammate's `line-correction.ts`; I wrote 1 of the 4 commits to `manual-adjustment.spec.ts` | 100% (136 / 136)                                     | None. The specs compare every error word for word. Most of them are not mine, so I do not claim this one                                                                                                                                                        |
| Refactoring case 3, PR #316            | `content-detail-panel.tsx` (frontend; 10 of 1086 lines mine)                                                                   | 16 of 28 hand-written mutants killed                 | Modes were tested one at a time, never a **combination** of conditions. These are mostly teammates' tests, so this shows the pattern in the team's suite, not my own choices                                                                                    |

```bash
git show origin/improvement/tdd-analysis:docs/tdd-analysis.md | sed -n 250,296p
git show origin/improvement/refactor-content-event-strategy:docs/refactoring-strategy-content-events.md | sed -n 130,137p
git show origin/improvement/refactor-invoice-validation-template-method:docs/refactoring-template-method-invoice-validation.md | sed -n 139,144p
git blame -w origin/staging -- backend/src/contents/content-event-history.service.ts | grep -c EvelynOct   # 201
git log origin/staging --format=%an -- backend/src/invoices/manual-adjustment.spec.ts                    # 1 of 4 mine
```

Read together, the survivors fall into three gaps, each a result of how I picked examples:

1. **The outcome's kind, not its content.** I asserted "a 400" or "a 422", not the message or the fields. (#311: 13
   messages in `audit-logs`; case 1: 20 survivors.)
2. **One example where a rule ranges over many values.** A rule about "every tier" was tested with one tier.
   (#311's `70da9a2c`, and section 3 here.)
3. **Combinations nobody chose on purpose.** The values that are not the subject of a test were whatever was handy:
   in `checkAuditLogQuery`, every test that sent an action filter also sent a category and a creator (section 4).

Coverage could not see any of them: in each case every line and branch ran. This matches Inozemtseva & Holmes (2014),
who found that coverage is only weakly to moderately correlated with a suite's effectiveness once the number of tests
is controlled for, and advise using it to find untested code, not as a quality target.

### What changes

#311 used mutation testing **after** the code to find gaps. That works, but it finds gaps one mutant at a time, and
only the kinds of faults its operators can make. This document adds criteria to **choose** tests: ISP for what goes
into a function, graph coverage for the paths through it. Gap 1 (messages) is #311's work and is not repeated here.
ISP targets gap 2, and the CFG targets gap 3.

## 2. Tools and how they were run

```bash
cd backend
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres DIRECT_URL=$DATABASE_URL   # local DB
npx stryker run --mutate 'src/audit-logs/audit-log-query.ts,src/rate-formula/rate-formula.ts' \
  --reporters clear-text,json      # staging: 1 min 53 s, 208 tests; + mine: 2 min 3 s, 217; + #311: 222; + #311 + mine: 231
node survivors.cjs reports/mutation/mutation.json                 # Appendix A
npm run test:cov                                                  # unit suite + coverage
npm run test:e2e                                                  # e2e suite, real Postgres
```

Results on this branch, after the two `[TEST]` commits:

- `npm run test:cov`: 290 files, 5023 tests, all passing (288 and 5014 before; the 9 new test cases are in 2 new
  files). Backend coverage stays at 100% statements (6501/6501), branches (3971/3971), functions (1917/1917) and
  lines (6115/6115).
- `npm run test:e2e` against the local Postgres: 729 passed, 24 skipped, 63 of 65 files passing. `test/seed-profiles.e2e-spec.ts`
  fails because it runs the `psql` command-line client, which is not installed on my laptop. This branch adds no e2e
  test and changes no source file.

Stryker 10 with the Vitest runner, as set up in `backend/stryker.config.mjs`. Its score is
(killed + timeout) / (killed + timeout + survived + no coverage).

## 3. Input Space Partitioning: a platform's tiers

### Why this function

`checkRateFormula` (`backend/src/rate-formula/rate-formula.ts`, PBI-8.1) checks the body of `PUT /rate-formula`. Its
richest input is a platform's list of bonus tiers, checked by `tiersError` (lines 121–154; all 75 lines from 108 to
182 are mine by `git blame -w`). The rules are checked in a fixed order and the first broken one is reported, which
the prototype's `bonusError` does too.

### Input domain model

Functionality-based characteristics for **one platform's `tiers`**, tested through `checkRateFormula`. The base
block of each characteristic is in **bold**: the list an admin normally saves, which is
`rate-formula.spec.ts`'s `VALID` Instagram tiers.

| Characteristic                     | Blocks                                                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A. What `tiers` is                 | **A1 a list** · A2 missing (`undefined`, `null`) · A3 another value (object, text, number)                                  |
| B. How many tiers                  | B1 none · B2 one · **B3 two** · B4 more than two                                                                            |
| C. Tiers are whole-number records  | **C1 every tier** · C2 a tier that is not an object · C3 a tier with a non-whole minimum · C4 a tier with a non-whole bonus |
| D. Values above 0                  | **D1 every value** · D2 a minimum of 0 · D3 a bonus of 0                                                                    |
| E. Values up to 999.999.999        | **E1 every value below it** · E2 a value exactly at it · E3 a minimum past it · E4 a bonus past it                          |
| F. Order as sent                   | **F1 ascending by minimum** · F2 not ascending                                                                              |
| G. Minimums                        | **G1 distinct** · G2 two equal                                                                                              |
| H. Bonus along the sorted minimums | **H1 rising** · H2 staying the same · H3 falling                                                                            |

Each characteristic splits its domain into blocks that do not overlap and together cover it. Two constraints:
when A ≠ A1, characteristics B–H do not apply; when B = B1, C–H do not apply.

### Coverage criterion: Base Choice

- **All Combinations** would need 3 × 4 × 4 × 3 × 4 × 2 × 2 × 3 = **6912** tests (`node -e "console.log(3*4*4*3*4*2*2*3)"`).
  Most of them break several rules at once, and only the first broken rule is reported, so they add little.
- **Pair-Wise** is meant for characteristics that interact. Here the rules are checked one after another and the
  interaction between broken rules is already pinned by one test ("reports one error per platform, the first the
  prototype would show").
- **Base Choice** fits: there is a natural valid base (the formula an admin saves), and each test changes **one**
  characteristic from it. That is exactly what my old tests did not do, because they changed C, D or E **and** B
  (to one tier) at the same time.

Base Choice needs 1 + Σ(blocks − 1) = 1 + 2 + 3 + 3 + 2 + 3 + 1 + 1 + 2 = **18** tests.

### Required tests mapped to existing tests

| #   | Test (base, with one block changed)      | Existing test in `rate-formula.spec.ts`                           |             |
| --- | ---------------------------------------- | ----------------------------------------------------------------- | ----------- |
| 1   | Base: two whole tiers, ascending, rising | "returns the formula as given"                                    | ✓           |
| 2   | A2                                       | "must be a list (undefined)", "(null)"                            | ✓           |
| 3   | A3                                       | "must be a list ({})", "(tier)", "(3)"                            | ✓           |
| 4   | B1                                       | "needs at least one tier"                                         | ✓           |
| 5   | B2                                       | "returns the formula as given" (TikTok's list there has one tier) | ✓           |
| 6   | B4                                       | "accepts more than five tiers per platform" (12)                  | ✓           |
| 7   | C2 beside a valid tier                   | only `[null]` alone (B2 + C2)                                     | **missing** |
| 8   | C3 beside a valid tier                   | only alone                                                        | **missing** |
| 9   | C4 beside a valid tier                   | only alone                                                        | **missing** |
| 10  | D2 beside a valid tier                   | only alone                                                        | **missing** |
| 11  | D3 beside a valid tier                   | only alone                                                        | **missing** |
| 12  | E2                                       | "accepts the largest amounts the prototype allows"                | ✓           |
| 13  | E3 beside a valid tier                   | only alone                                                        | **missing** |
| 14  | E4 beside a valid tier                   | only alone                                                        | **missing** |
| 15  | F2 with two tiers                        | "sorts the tiers by minimum" uses three (B4 + F2)                 | **missing** |
| 16  | G2                                       | "rejects two tiers with the same minimum"                         | ✓           |
| 17  | H2                                       | "rejects a bonus that stays the same as the minimum rises"        | ✓           |
| 18  | H3                                       | "rejects a bonus that falls as the minimum rises"                 | ✓           |

**18 required, 10 already covered, 8 missing.** With #311 merged, 12 are covered: its `70da9a2c` adds "rejects a
fractional tier after a whole one" (row 8, C3) and "rejects a tier past 999.999.999 after one within it" (row 13, E3).
So 2 of my 8 repeat #311's cases once both are merged, and 6 are new in either base. The 8 are in a new file,
`backend/src/rate-formula/rate-formula.isp.spec.ts` (commit `f9a773ec`), named after their blocks (C2 … F2). It is a
new file so it does not conflict with #311's changes to `rate-formula.spec.ts`. Each test also checks that the tiers
are the **only** field with an error.

### What they found

All 8 passed on the current code: **no bug**. What they add is in Stryker:

| `rate-formula.ts`       | Killed | Survived | Timeout | Score                                   |
| ----------------------- | ------ | -------- | ------- | --------------------------------------- |
| `staging`               | 195    | 10       | 0       | 95.12%                                  |
| `staging` + `f9a773ec`  | 197    | 7        | 1       | 96.59% (96.10% with the timeout as one) |
| `staging` + #311        | 197    | 7        | 1       | 96.59% (96.10% with the timeout as one) |
| `staging` + #311 + mine | 197    | 8        | 0       | 96.10%                                  |

- **Killed on `staging`:** mutant 159, line 131, `tiers.every(isWholeTier)` → `tiers.some(...)`, by C2; mutant 179,
  line 138, `tiers.some(... > MAX_TIER_AMOUNT ...)` → `tiers.every(...)`, by E3. Both survived every existing test.
- **With #311**, the same two are killed by its `70da9a2c` ("rejects a fractional tier after a whole one", "rejects a
  tier past 999.999.999 after one within it"). My tests add no kill there.
- **The timeout is not a kill:** mutant 93, the static one on line 56 (`new Intl.NumberFormat('id-ID', {})`), timed
  out in two runs and survived in two. It is built once when the module loads, so it never takes effect (#311
  section 5). Counting it as a survivor, every column after `staging` is 96.10%.
- **The 8 left in every base**, by line: 86 (reported wrongly; applied by hand it fails 19 tests, #311), 172 and 179
  (×5, the placeholders returned only when `checkRateFormula` then throws, so they are equivalent), 56 (×2, static).
  None is a gap that a test can close.

So the mutation score cannot tell Base Choice and #311 apart. What differs is how the tests were found. #311 added
two cases after Stryker showed two survivors. Base Choice produced those two from the model before any mutant
existed, plus 6 more that pin the same "beside a valid tier" case for the other rules. No mutant needed those 6, but
the criterion does.

## 4. Control Flow Graph: `checkAuditLogQuery`

### Why this function

It has the highest cyclomatic complexity of my backend functions. I ranked every function in my four backend modules
with ESLint's `complexity` rule (ESLint 9.39.5, `typescript-eslint` parser, a config outside the repository):

```bash
npx eslint --no-config-lookup -c cyclo.config.js --format json <copies of the module files>   # rule: complexity ['warn', 0]
```

| Function             | File                                          | Cyclomatic complexity |
| -------------------- | --------------------------------------------- | --------------------- |
| `checkAuditLogQuery` | `audit-logs/audit-log-query.ts:47`            | **11**                |
| `checkBufferDays`    | `deadline-buffer/deadline-buffer-input.ts:14` | 8                     |
| `checkAmount`        | `rate-formula/rate-formula.ts:76`             | 8                     |
| `tiersError`         | `rate-formula/rate-formula.ts:121`            | 8                     |
| `filterOptions`      | `audit-logs/audit-logs.service.ts:138`        | 6                     |

`audit-log-query.ts` is 90 of 90 lines mine (SCRUM-296). The existing tests take all 28 edges of its graph (below),
and `npm run test:cov` on this branch reports statements 32/32, branches 23/23, functions 6/6, lines 25/25.

### The graph

One node per decision or block; `reject()` throws, so its nodes go straight to the exit. Calls to `calendarDay` and
`listOf` are single nodes (the graph is for this function only; they can throw too, see Limits).

```mermaid
flowchart TD
  n1{"n1: page below 1"} -->|yes| n2["n2: reject page"]
  n1 -->|no| n3{"n3: from = calendarDay, to = calendarDay; from?"}
  n3 -->|yes| n4{"n4: to?"}
  n3 -->|no| n7
  n4 -->|yes| n5{"n5: from after to"}
  n4 -->|no| n7
  n5 -->|yes| n6["n6: reject order"]
  n5 -->|no| n7{"n7: actors … creators = listOf ×4; from?"}
  n7 -->|yes| n9["n9: push OccurredBetween"]
  n7 -->|no| n8{"n8: to?"}
  n8 -->|yes| n9
  n8 -->|no| n10
  n9 --> n10{"n10: actors?"}
  n10 -->|yes| n11["n11: push ActedBy"] --> n12
  n10 -->|no| n12{"n12: categories?"}
  n12 -->|yes| n13["n13: push InCategories"] --> n14
  n12 -->|no| n14{"n14: actions?"}
  n14 -->|yes| n15["n15: push WithActions"] --> n16
  n14 -->|no| n16{"n16: creators?"}
  n16 -->|yes| n17["n17: push AboutCreators"] --> n18
  n16 -->|no| n18["n18: return"]
  n2 --> X(("exit"))
  n6 --> X
  n18 --> X
```

**Cyclomatic complexity** (McCabe 1976): V(G) = E − N + 2 = 28 − 19 + 2 = **11**, the same as the 10 decisions
(`page < 1`, the three parts of `from && to && from > to`, the two of `from || to`, and the four lists) plus one, and
the same as ESLint.

### Test requirements

```bash
node cfg.cjs cfg-before.log     # Appendix A: the edge list above, scored against the paths the probe recorded
```

To see which paths the existing tests take, I temporarily replaced the function with a copy that records each node
it passes, ran the whole unit suite (288 files, 5014 tests, all passing), and restored the file
(`git checkout -- src/audit-logs/audit-log-query.ts`). The function ran 32 times: 18 ended in it (return, or one of
its two `reject` nodes) and 14 stopped inside `calendarDay` or `listOf`, which rejected a bad value.

| Criterion       | Requirements                                                        | Infeasible | Covered by the existing tests |
| --------------- | ------------------------------------------------------------------- | ---------- | ----------------------------- |
| Edge (= branch) | 28 edges                                                            | 0          | **28 / 28**                   |
| Edge-Pair       | 40 pairs                                                            | 3          | **35 / 37**                   |
| Prime Path      | 146 (the graph has no loop, so every prime path is a complete path) | 80         | 10 / 66                       |

**The 3 infeasible edge pairs** all come from reading `from` twice, at n3 and again at n7:

- n3 → n7 → n9: `from` was absent at n3, so it is absent at n7.
- n4 → n7 → n8 and n5 → n7 → n8: `from` was present at n4 or n5, so it is present at n7.

The same reason makes 80 of the 146 complete paths infeasible (the date part has 9 routes to n10 in the graph and 4
in practice).

**The 2 edge pairs that 100% branch coverage left out:**

- n12 → n14 → n15: no category filter, then an action filter.
- n15 → n16 → n18: an action filter, then no creator filter.

Every edge was taken, but the only call that got past the lists with an action filter ("turns each filter SCRUM-297
sends … into its specification") also sent a category and a creator. So `actions` was never read without its neighbours.

### Criterion chosen: Edge-Pair, not Prime Path

This was a decision, made before writing the test, so "10 of 66 prime paths" is a criterion not chosen, not a gap
left open.

- **Subsumption.** In Ammann & Offutt's ordering of structural graph criteria (ch. 7), Prime Path Coverage subsumes
  Edge-Pair Coverage, which subsumes Edge Coverage, which subsumes Node Coverage. A stronger criterion catches more,
  at more cost. Branch coverage is Edge Coverage, and it was already 100%. Edge-Pair is the next step up.
- **Cost.** Prime Path would need 66 feasible tests, 56 more than the existing 10. They are the 2 rejects, plus the 4
  feasible date routes times the 16 on/off combinations of the four filter lists. Edge-Pair needs 37 requirements, of
  which 35 were already met, so it cost **one** test.
- **Benefit.** The four filter `if`s are independent. Each reads its own list and pushes its own specification;
  none reads a variable another one sets. What could go wrong between them is a filter that depends on its
  neighbour, and Edge-Pair checks each filter with its neighbour present and absent. The other 56 prime paths only
  multiply those same independent on/off choices, so they test combinations whose results are fixed once each pair
  is right. If a later change made one filter depend on another (a shared variable or an `else`), the graph would
  change, and so would the choice.

One new test covers both missing pairs: `backend/src/audit-logs/audit-log-query.paths.spec.ts` (commit `caf592c8`),
"reads an action filter alone". After it, edge pairs are 37 / 37 in both bases.

### What it found

The test passes: **no bug**. I reran the probe with #311 merged and my path test taken out (289 files, 5043 tests, all
passing; `cfg.cjs cfg-311.log`). It still finds the same 35 of 37 edge pairs, so #311 does not close this gap; my test
does in both bases. Stryker does not move in either base:

| `audit-log-query.ts`    | Killed | Survived | Score  |
| ----------------------- | ------ | -------- | ------ |
| `staging`               | 45     | 15       | 75.00% |
| `staging` + `caf592c8`  | 45     | 15       | 75.00% |
| `staging` + #311        | 58     | 2        | 96.67% |
| `staging` + #311 + mine | 58     | 2        | 96.67% |

**What the 75% on `staging` is made of.** The 15 survivors:

- **13 blank messages**, mutants 22–24 and 34–43, on lines 51, 53, 54, 56, 59, 62, 65, 68 (two), 71, 74, 77 and 80.
  Each empties the text of a 400 refusal, such as "page must be 1 or greater" or the `actor must be …` message. On
  `staging` the tests check only that the error is a `BadRequestException`, not what it says. This is gap 1 from
  section 1. **#311 kills all 13**: each is killed by a case of its "names the filter it refuses and what that filter
  takes" test, from `2a64c5d6`.
- **2 equivalent mutants**, 28 and 29 on line 56. They replace the presence checks in the `from && to` part of the
  date-order condition, with `true` and with `from || to`. A day left out is `undefined`, and comparing it to a day
  is always false, so the checks only satisfy the type checker (#311 section 5). They survive in every base.

So no survivor is a missing path: once #311 is merged, only the 2 equivalent mutants remain, and no test can kill
them.

This is a result, not a failure. The missing path was real: a bug that dropped the action filter when no category was
sent would have passed every existing test. But Stryker's operators change one expression at a time, so no mutant
looks like that bug, and the mutation score cannot show the gap. **Graph coverage and mutation testing measure
different things**, and neither replaces the other.

This matches what Just et al. (FSE 2014) report. Their abstract states that, over 357 real faults in 5 open-source
programs, a suite's mutant detection correlates with its real-fault detection "independently of code coverage". It
also says the results "reveal some inherent limitations" of mutation analysis. The abstract gives no figure for how
many real faults are coupled to mutants, so I do not quote one. My reading, which goes no further than those two
statements: a high mutation score is good evidence about the faults that mutation operators can imitate, but not about every fault. A
fault that no operator produces, such as a filter that is lost when another filter is absent, needs another
criterion to find it. Here that criterion was Edge-Pair Coverage.

## 5. How this matches the literature

Each claim is tied to the source it comes from. All five were checked against the publisher's or authors' pages; the
abstracts of the two FSE/ICSE papers were read in full.

| Practice used here                                   | Source                                                                                                                                                                                                | What the source says, and how it applies                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do not stop at coverage                              | L. Inozemtseva and R. Holmes, "Coverage Is Not Strongly Correlated with Test Suite Effectiveness", ICSE 2014, pp. 435–445                                                                             | Coverage is only weakly to moderately correlated with effectiveness once suite size is controlled for; use it to find untested code, not as a target. My modules were at 100% and still had the gaps in section 1.                                                                                                    |
| Use mutants to judge tests                           | R. Just, D. Jalali, L. Inozemtseva, M. D. Ernst, R. Holmes, G. Fraser, "Are Mutants a Valid Substitute for Real Faults in Software Testing?", FSE 2014, pp. 654–665                                   | On 357 real faults in 5 open-source programs, mutant detection correlated with real-fault detection "independently of code coverage". The abstract also says the results reveal some inherent limitations of mutation analysis. Section 4 shows one such limit in this code: a missing path that no mutant resembles. |
| Mutation testing in daily development                | G. Petrović, M. Ivanković, G. Fraser, R. Just, "Does Mutation Testing Improve Testing Practices?", ICSE 2021, pp. 910–921                                                                             | At Google, on almost 15 million mutants, developers shown surviving mutants wrote more tests and improved their suites over time, and mutants were coupled with real high-priority faults. That supports using Stryker per story, as #311 did and as sections 3–4 do.                                                 |
| Partition the input and pick a combination criterion | P. Ammann and J. Offutt, _Introduction to Software Testing_, 2nd ed., Cambridge University Press, 2016, ch. 6 (Input Space Partitioning: input domain modelling, combination strategies, constraints) | Blocks must not overlap and must cover the domain; Each Choice is the weakest criterion, and Base Choice changes one characteristic at a time from a base chosen from normal use. Section 3 applies it, and section 1 shows my old tests were near Each Choice.                                                       |
| Graph coverage, edge pairs and prime paths           | Ammann and Offutt, ch. 7 (Graph Coverage, incl. structural criteria and subsumption)                                                                                                                  | Edge coverage (= branch coverage) is subsumed by Edge-Pair, which is subsumed by Prime Path. Section 4 measures all three on one function.                                                                                                                                                                            |
| Cyclomatic complexity                                | T. J. McCabe, "A Complexity Measure", IEEE Transactions on Software Engineering, SE-2(4), 1976, pp. 308–320                                                                                           | V(G) = E − N + 2 from the control flow graph; also the number of basis paths, a floor for path-based testing. Used to choose the function and checked against ESLint (both 11).                                                                                                                                       |

## 6. Limits

- **One function per method.** The model in section 3 is mine; another tester could pick other characteristics or
  blocks. Base Choice also depends on the base: I took the list an admin normally saves.
- **No bug found.** All 9 new test cases passed on the current code. The gains are 2 mutants killed on `staging`
  (none on top of #311, which kills the same two), 6 Base Choice requirements that #311 does not meet, and 2 edge
  pairs that neither base covered. I do not claim more.
- **The path probe covers the unit suite only.** The e2e suite also calls `checkAuditLogQuery` through the API; its
  paths were not recorded.
- **The graph is for one function.** Calls to `calendarDay` and `listOf` are single nodes; their own branches and the
  exceptions they throw (14 of the 32 calls) are not edges in it.
- **Mutant ids differ from those in #311's doc**, because #311 mutated four modules at once. My four runs mutate the
  same two files, so their ids match each other. Survivors are compared with #311 by line and change. One static
  mutant flips between "survived" and "timeout" between runs; the scores are given both ways.
- **The "+ #311" base is a merge that does not exist yet.** It is #311's branch as it is today, merged onto this one
  in a throwaway worktree. If #311 changes before it is merged, those columns may change.
- **"Near Each Choice" is my reading** of my old tests against Ammann & Offutt's criteria, made after the fact; I did
  not name a criterion when I wrote them.
- **The literature is about other code.** Inozemtseva & Holmes and Just et al. studied Java programs, and Petrović et
  al. studied Google's codebase. Their results are correlations over many programs; they do not predict what one
  function in this repository will show.

## Appendix A: scripts

Kept outside the repository; their logic is here so the numbers can be reproduced.

- **`survivors.cjs <mutation.json>`**: for each file in Stryker's JSON report, counts mutants by status, prints the
  score as (killed + timeout) / (killed + timeout + survived + no coverage), and lists each survivor with its line,
  mutator and replacement.
- **The path probe**: a copy of `checkAuditLogQuery` with the same logic, which pushes a node name (n1 … n18) as it
  passes each node and, in a `finally`, appends the path to the file named by `CFG_LOG`. Run with
  `CFG_LOG=cfg-before.log npx vitest run`, then the original file is restored with `git checkout`.
- **`cfg.cjs <log>`**: holds the 28 edges of the graph above. It computes V(G); builds every edge pair (a → b → c);
  enumerates every complete path; marks as infeasible those where n7 does not take the branch n3 took for `from`; and
  counts which edges, edge pairs and complete paths the logged paths cover.

## Talking points

For explaining this out loud, in order. Each number is from the sections above.

1. **What I did before.** Test-first, by example, one example per rule. I even wrote down a partition of each field,
   but tested each block once, on its own: close to Each Choice, the weakest combination criterion (Ammann & Offutt,
   ch. 6).
2. **Why that was a flaw, not bad luck.** 14 of 19 faulty-tier tests sent the faulty tier alone, so "every tier" and
   "some tier" could not be told apart. The same habit shows up as survivors at 100% coverage: 54 in #311, 20 in
   refactoring case 1. They fall into three gaps: the kind of outcome checked but not its content; one example
   where a rule covers many values; and combinations nobody chose. Coverage cannot see these, which is what
   Inozemtseva & Holmes (ICSE 2014) found: coverage is a weak guide to how good a suite is.
3. **ISP, Base Choice, on the rate formula's tiers.** 8 characteristics, 18 required tests. 10 existed on `staging`
   and 12 with #311. I added the 8 that `staging` lacked. On `staging` they kill the 2 `every`/`some` mutants
   (195 → 197 of 205). With #311 they kill nothing new, because #311 found the same two from Stryker afterwards.
   The point: the criterion finds them before any mutant exists, plus 6 cases that #311 does not have.
4. **CFG, edge pairs, on `checkAuditLogQuery`.** It is my most complex function: V(G) = 11 by McCabe (1976), the same
   as ESLint. Branch coverage was 100%, yet 2 of 37 feasible edge pairs were never taken: no test sent an action
   filter without a category and a creator filter. This held in both bases. One test closes it. I chose Edge-Pair
   over Prime Path on purpose: 1 test instead of 56 more, for independent filters (Ammann & Offutt, ch. 7).
5. **What mutation testing said about the CFG test.** Nothing: 75.00% before and after on `staging`, 96.67% before
   and after with #311. The 75% is 13 blank messages, which #311 kills, plus 2 equivalent mutants. No mutant looks
   like "a filter dropped when another is absent". Just et al. (FSE 2014) show that mutants track real faults
   independently of coverage, but also that mutation analysis has limits. This is one of them, so graph coverage
   and mutants are both needed.
6. **Why this is practice, not taste.** Petrović et al. (ICSE 2021) found at Google that developers shown surviving
   mutants wrote more and better tests over time. That is how #311 and this work use Stryker: per story, as a check
   on tests chosen by a criterion.
7. **Honest limits.** No bug found: all 9 new tests passed on the current code. One function per method, my own
   input model, and the unit suite only for the path probe.

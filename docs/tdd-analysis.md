# TDD in my modules, measured

Branch `improvement/tdd-analysis`, based on `origin/staging` at `94a12376` (5 Dec 2026). Author: EvelynOct.

This document has two parts. Sections 2 to 4 measure what test-driven development did for development and for
later maintenance, from my git history and the test runners. Section 5 adds a tool that makes TDD more thorough:
Stryker mutation testing, run on my modules before and after closing the gaps it found.

Every number below comes from a command in this document, run on 7 Dec 2026. Where something could not be measured,
it says so.

## 1. Scope and method

### My modules

I did not pick the modules by hand. I counted the lines I added per source directory, then checked who owns the
lines that are there today:

```bash
git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --numstat --format= \
  -- 'backend/src/**/*.ts' 'frontend/src/**/*.ts' 'frontend/src/**/*.tsx' \
  | awk '{split($3,p,"/"); d=p[1]"/"p[2]"/"p[3]; a[d]+=$1} END{for(k in a) print a[k], k}' | sort -rn

# current lines per author, for each candidate directory
for f in $(git ls-files <dir> | grep -E '\.tsx?$'); do
  git blame -w --line-porcelain origin/staging -- "$f" | grep '^author-mail'
done | sort | uniq -c | sort -rn
```

| Module                                         | My lines today                        | Share | Kept?                                         |
| ---------------------------------------------- | ------------------------------------- | ----- | --------------------------------------------- |
| `backend/src/deadline-buffer` (SCRUM-298)      | 859 of 859                            | 100%  | yes                                           |
| `backend/src/audit-logs` (SCRUM-296)           | 1219 of 1219                          | 100%  | yes                                           |
| `backend/src/rate-formula` (PBI-8.1)           | 1304 of 1590                          | 82%   | yes                                           |
| `backend/src/auth/email` (SCRUM-240)           | 1539 of 2685                          | 57%   | yes (the other 43% is a teammate's SCRUM-241) |
| `frontend/src/components/auth`                 | 1143 of 1286                          | 89%   | yes, coverage only                            |
| `frontend/src/components/executive-dashboard`  | 964 of 1494                           | 65%   | yes, coverage only                            |
| `backend/src/email`                            | 0 in the top three authors            | –     | no: teammates wrote it                        |
| `backend/src/contents`, `invoices`, `creators` | I add a lot, but a teammate owns more | –     | no                                            |

The frontend modules are in the coverage numbers only. Stryker is set up for the backend alone, and I did not add it
to the frontend.

**Period:** my first commit is 22 Sep 2026, my last on `origin/staging` is 30 Nov 2026. 542 non-merge commits.

### Limits of the data

- **Commit times do not prove the order I typed things in.** 273 of the 541 gaps between my consecutive commits are
  under a minute, and 97 commits have a commit date different from their author date. I often wrote a story's tests
  and code, then recorded them as a RED commit followed by a GREEN commit. The history shows that every GREEN came
  with a failing test first, in that order; it cannot show how many minutes passed between them.
  ```bash
  git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --format='%at' | sort -n \
    | awk 'NR>1{g=$1-p; if (g<60) s++; n++} {p=$1} END{print s " of " n}'
  ```
- **Tags are what I wrote in the subject.** A `[TEST]` commit is a test added after the code already passed, so it is
  not counted as RED.
- **CI history was not read run by run.** I used `gh` to find the pull requests that carried teammates' changes to my
  modules, not to replay every check.

## 2. TDD discipline

### Commits per month

```bash
git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --format='%ad %s' --date=format:%Y-%m \
  | awk '{m=$1; t="other"; if ($0~/\[RED\]/) t="RED"; else if ($0~/\[GREEN\]/) t="GREEN";
          else if ($0~/\[REFACTOR\]/) t="REFACTOR"; else if ($0~/\[TEST\]/) t="TEST"; c[m","t]++} ...'
```

Tags are matched anywhere in the subject, so `[OWASP : A01] [GREEN] ...` counts as GREEN.

| Month     | RED     | GREEN   | REFACTOR | TEST   | Other  | Total   |
| --------- | ------- | ------- | -------- | ------ | ------ | ------- |
| Sep 2026  | 15      | 17      | 4        | 1      | 3      | 40      |
| Oct 2026  | 80      | 79      | 22       | 21     | 6      | 208     |
| Nov 2026  | 119     | 120     | 13       | 22     | 20     | 294     |
| **Total** | **214** | **216** | **39**   | **44** | **29** | **542** |

"Other" is 14 `[DOCS]`, 7 `[CHORE]`, 4 `[FIX]`, 2 `[STYLE]` and 2 untagged commits. RED and GREEN stay within two of
each other every month: almost every change to behaviour came as a pair.

### RED before GREEN

For each GREEN commit, I looked at my previous 10 non-merge commits reachable from it. It passes if one of them is
RED and touched a test file (`*.spec.ts`, `*.test.ts(x)`, `*.e2e-spec.ts`) in the same module as the source the GREEN
changed. A module is `backend/src/<x>` or the source file's folder on the frontend. A RED that touched `backend/test/`
(the e2e suite) counts for any backend module.

```bash
node red-before-green.mjs <repo> origin/staging evelyne.aritonang72@gmail.com   # script in Appendix A
```

|                                                                   | GREEN commits | Share |
| ----------------------------------------------------------------- | ------------- | ----- |
| A RED with a test in the same module among my previous 10 commits | 213 of 216    | 98.6% |
| ...and that RED is my immediately previous commit                 | 207 of 216    | 95.8% |

The three exceptions, honestly:

| GREEN                                                       | Why no RED came first                                                                                                                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2f31e044` Turn row-level security on for `deadline_buffer` | The failing test already existed. It was written by a teammate, so there was no RED of mine to write. This is the best example of a test catching a defect; see section 3.3.       |
| `01cc6dac` Add content event history persistence            | A migration and schema change. Its REDs came just before (`9585f585`, `867d8482`), but their tests are in `backend/src/contents/`, not `backend/prisma/`, so the rule misses them. |
| `a522c585` Update Content Plan page tests                   | Mis-tagged: it changes only a test file. It should have been `[TEST]`.                                                                                                             |

## 3. Effect on development

### 3.1 Test code written per line of source code

```bash
# all my commits
git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --numstat --format= \
  -- 'backend/**/*.ts' 'frontend/**/*.ts' 'frontend/**/*.tsx' \
  | awk '$1!="-"{ if ($3 ~ /\.(spec|test|e2e-spec)\.tsx?$/) t+=$1; else s+=$1 } END{print t, s, t/s}'
# per module, unit specs next to the code
git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --numstat --format= -- backend/src/<module>
```

| Scope                        | Test lines added | Other lines added | Test : code |
| ---------------------------- | ---------------- | ----------------- | ----------- |
| All my `.ts`/`.tsx` commits  | 29,648           | 15,103            | **1.96**    |
| `deadline-buffer` unit specs | 534              | 333               | 1.60        |
| `audit-logs` unit specs      | 748              | 485               | 1.54        |
| `rate-formula` unit specs    | 1,083            | 610               | 1.78        |
| `auth/email` unit specs      | 1,122            | 542               | 2.07        |

For every line of code I wrote about two lines of tests. The per-module figures count only the unit specs inside the
module. Each module also has e2e tests against a real Postgres in `backend/test/`, for example
`deadline-buffer-api.e2e-spec.ts`, `audit-logs-query.e2e-spec.ts` and `login-code-issuer.e2e-spec.ts`.

### 3.2 Coverage per module

```bash
cd backend && DATABASE_URL=... DIRECT_URL=... npm run test:cov   # 288 files, 5014 tests before section 5, 5035 after; all pass
node cov-by-module.cjs coverage/coverage-summary.json backend/src/<module>/   # Appendix A

cd frontend && npx vitest run --coverage --coverage.include='src/components/auth/**' \
  --coverage.include='src/components/executive-dashboard/**' src/components/auth src/components/executive-dashboard
```

| Module                                                  | Statements | Branches | Functions | Lines   |
| ------------------------------------------------------- | ---------- | -------- | --------- | ------- |
| `backend/src/deadline-buffer` (5 files)                 | 58/58      | 33/33    | 22/22     | 56/56   |
| `backend/src/audit-logs` (5 files)                      | 102/102    | 47/47    | 38/38     | 88/88   |
| `backend/src/rate-formula` (3 files)                    | 123/123    | 65/65    | 33/33     | 118/118 |
| `backend/src/auth/email` (17 files)                     | 158/158    | 74/74    | 42/42     | 150/150 |
| `frontend/src/components/auth` (4 files)                | 182/182    | 90/90    | 39/39     | 163/163 |
| `frontend/src/components/executive-dashboard` (6 files) | 77/77      | 46/46    | 36/36     | 72/72   |

Every measure is 100% in every module. The frontend figures come only from the tests inside those two folders, so no
other page's test lends them coverage. Section 5 shows why 100% is not the end of the story.

### 3.3 Defects that tests caught

```bash
git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges -i -E \
  --grep='reproduc|caught|regression|\bbug\b|\[FIX\]|broke'
git log origin/staging --format='%h %ad %an | %s' --date=short -- backend/test/data-api-access.e2e-spec.ts
```

| Commit                                             | Defect                                                                                                                                                                                                                                        | Test that caught it                                                                                                                                                                                                                                                                                                                                                                                 | Without the test                                                                                                                                                                                                              |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `61959196` → `2f31e044` (23 Nov, 21 minutes apart) | The new `deadline_buffer` table was open to Supabase's Data API roles: no row-level security and no revoke.                                                                                                                                   | `backend/test/data-api-access.e2e-spec.ts` ("keeps row-level security on for every app table"). It lists every table in the database, so it failed on mine as soon as the migration ran. **A teammate wrote this test** (`b71484eb`, 28 Sep).                                                                                                                                                       | Anyone holding the project's public Supabase key could have changed the one buffer every deadline rule is drawn with (OWASP A01:2025, A02:2025).                                                                              |
| `1100dd49`, test `57c07eff` (4 Nov)                | A rate limit of 5 code requests per hour, checked by "count, then insert" in one transaction, lets simultaneous requests through.                                                                                                             | Before choosing the design I ran an experiment (`backend/scripts/login-code-lock-experiment.mjs`, `f5ed4541`): without a lock **12 of 12** simultaneous requests were issued, in 3 rounds out of 3. With `pg_advisory_xact_lock`, **5 of 12** every round. The e2e test `login-code-issuer.e2e-spec.ts` ("lets exactly five of twelve simultaneous requests for one email through") now holds that. | The limit against inbox flooding (OWASP A06:2025) would have been bypassable by sending requests in parallel. The unlocked version was never committed: the experiment decided the design. See `docs/SCRUM-240-learnings.md`. |
| `f3b666b4` → `fb95e679` (14 Oct, same day)         | My own GREEN made the rate formula amounts `integer` columns. An integer column rounds what it is given (1.5 becomes 2) before any check constraint sees it, so a fractional write that skipped the validator was rounded instead of refused. | **None.** I changed the columns to `numeric`, but no test file changed in that commit. The rounding happens in Postgres, which the unit tests replace with a fake.                                                                                                                                                                                                                                  | This is a gap, listed in section 6. A teammate later did the same for the max penalty days (`1c3552dc`).                                                                                                                      |

## 4. Effect on maintenance and iteration

### 4.1 Refactoring without touching the tests

```bash
for c in $(git log origin/staging --author=evelyne.aritonang72@gmail.com --no-merges --format=%h --grep='\[REFACTOR\]'); do
  git show --name-only --format= $c | grep -qE '\.(spec|test|e2e-spec)\.tsx?$' || echo $c
done
```

16 of my 39 `[REFACTOR]` commits changed source code and **no test file**. The tests that were already there stayed
the same and still passed, which is the evidence that behaviour did not change. Three examples:

| Commit                 | Change                                                                                                                                                   | Tests left alone               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `52df4b82` (SCRUM-240) | `code-request.service.ts`: named the minute arithmetic (`addMinutes`, `minutesUntil`) instead of repeating it three times.                               | `code-request.service.spec.ts` |
| `31889a21` (SCRUM-296) | `audit-logs.service.ts`: mapped each creator id to its named creator, so a Log Aktivitas row takes the creator as found and the non-null assertion goes. | `audit-logs.service.spec.ts`   |
| `a04ddefb` (PBI-8.1)   | `rate-formula.ts`: formatted rupiah with `Intl` instead of a backtracking regex.                                                                         | `rate-formula.spec.ts`         |

The other 23 refactors also changed tests, mostly to move or rename test cases with the code (for example `de294463`,
which removed old deadline helpers and moved their cases into `deadline-window.spec.ts`).

### 4.2 Teammates changing my modules later

```bash
git log origin/staging --no-merges --format='%h %ad %an | %s' -- backend/src/<module> | grep -v EvelynOct
git show --numstat <commit> -- backend/src/<module>
gh pr list --state all --search <commit>
```

| Module                          | Changes by teammates                                                                                                                                               | Did my tests need to change?                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deadline-buffer`, `audit-logs` | None yet.                                                                                                                                                          | –                                                                                                                                                                                                                                                                                                                                                                                  |
| `rate-formula`                  | 10 commits. PBI-8.2 max penalty days (`346ab124`, `661e6b96`, `1c3552dc`, PR #100 → #114), SCRUM-295 Log Aktivitas recording (`dc2c5594` ... `51ad75d5`, PR #228). | Both teammates worked RED → GREEN on top of my specs and mostly **added** cases (+99, +21, +18, +16 lines). `346ab124` changed 10 of my lines (4 in `rate-formula.spec.ts`, 6 in `rate-formula.e2e-spec.ts`) to carry the new field, e.g. "accepts zero for the Specific bonus and the daily penalty" became "... and its day cap". None of my assertions was removed or loosened. |
| `auth/email`                    | 16 commits, mostly a teammate's SCRUM-241 code verification built beside my code request, then `f1d99e0a` (PR #267).                                               | `f1d99e0a` moved where an Admin lands after signing in, from `/admin/creators` to `/admin/dashboard`. It changed 12 pinned lines in 8 test files; 1 of them was mine (`frontend/src/lib/email-sign-in-api.test.ts`), the rest were teammates'. Because the old path was pinned, the change had to be made on purpose, in a RED commit, not slip in.                                |

### 4.3 What the coverage gates protect

A per-folder threshold in `backend/vitest.config.ts` makes `npm run test:cov` (and therefore CI) fail when anyone adds
a line or branch there without a test.

| Commit              | Gate                                                                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `b55378a2` (4 Nov)  | Measure the email sign-in Nest modules (`auth/email/*.module.ts`) instead of excluding them, and hold `src/email/**` (outgoing mail, a teammate's module that my sign-in sends through) to 100% (SCRUM-240) |
| `76c2e50b` (23 Nov) | `src/audit-logs/**` at 100% (SCRUM-296)                                                                                                                                                                     |
| `c6b0afe1` (23 Nov) | `src/deadline-buffer/**` at 100% (SCRUM-298)                                                                                                                                                                |

`src/auth/**`, which includes `auth/email`, was gated at 100% by a teammate (`d953c1ba`). `src/rate-formula` has no
gate; it is at 100% today, but nothing keeps it there.

## 5. Making TDD more efficient and thorough

### Mutation testing with Stryker

**What it is.** Stryker (`backend/stryker.config.mjs`, set up by a teammate in `a7e95ce6`) makes small changes to the
source, one at a time: it flips `<` to `<=`, empties a string, replaces `every` with `some`, drops a branch. Each change
is a _mutant_. It reruns the tests that cover that line against each mutant. If a test fails, the mutant is **killed**.
If every test still passes, it **survived**: the line runs during the tests, but no assertion depends on it.

**Why coverage was not enough.** All six of my modules were at 100% line, branch, function and statement coverage
(3.2). Coverage only says a line _ran_. Stryker found 54 places where a line ran and no test would notice if it were
wrong.

**How I ran it.** One run on all four backend modules, so the 2.5-minute dry run happens once:

```bash
cd backend
DATABASE_URL=... DIRECT_URL=... npx stryker run \
  --mutate 'src/deadline-buffer/**/*.ts,src/audit-logs/**/*.ts,src/rate-formula/**/*.ts,src/auth/email/**/*.ts,!src/**/*.spec.ts,!src/**/*.module.ts' \
  --reporters clear-text,json
node mutation-by-module.cjs reports/mutation/mutation.json      # Appendix A
```

Two things I had to find out first:

- Stryker keeps only the **last** `--mutate` flag. Passing one flag per pattern left only `!src/**/*.module.ts` and
  mutated nothing, so the patterns go in one comma-separated list.
- The module specs boot Nest, which needs `DATABASE_URL` and `DIRECT_URL` set, or the dry run crashes with
  `Cannot convert object to primitive value`.

The baseline took 239 s and the run after the fixes 196 s, on my laptop with Stryker's default concurrency.

#### Before and after

| Module            | Mutants | Before: killed / survived | Before score | After: killed / timeout / survived | After score |
| ----------------- | ------- | ------------------------- | ------------ | ---------------------------------- | ----------- |
| `deadline-buffer` | 124     | 121 / 3                   | 97.58%       | 122 / 2 / 0                        | 100.00%     |
| `audit-logs`      | 226     | 193 / 33                  | 85.40%       | 222 / 0 / 4                        | 98.23%      |
| `rate-formula`    | 244     | 231 / 13                  | 94.67%       | 236 / 0 / 8                        | 96.72%      |
| `auth/email`      | 292     | 287 / 5                   | 98.29%       | 292 / 0 / 0                        | 100.00%     |
| **Total**         | **886** | **832 / 54**              | **93.91%**   | **872 / 2 / 12**                   | **98.65%**  |

No mutant had "no coverage" in either run. Stryker counts a timeout as detected. Of the two in `deadline-window.ts`,
mutant 642 was killed in the baseline and only timed out this time. Mutant 648 is one of the equivalent mutants below.
Counting it as a survivor instead, the after score is 98.53% (873 of 886).

**What is left.** 13 mutants are not killed by a test in Stryker's report: the 12 survivors and timeout 648. Below,
each has its reason: 9 are equivalent (648 among them), 2 never take effect, 1 is unspecified behaviour, and 1 Stryker
misreports (the existing tests do kill it).

#### Tests added

Each gap got a `[TEST]` commit that only adds or extends a spec. No source file changed.

| Commit     | Module            | Gap Stryker showed                                                                                                       | Mutants killed |
| ---------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `2a64c5d6` | `audit-logs`      | Refusals were checked as "a 400", never by message, so a blank message or filter name passed.                            | 13             |
| `92573394` | `audit-logs`      | Nothing checked which columns an entry reads, which creator ids the filter options look up, or that creators are sorted. | 16             |
| `70da9a2c` | `rate-formula`    | Every tier test used one tier, so checking "some" tiers instead of "every" tier passed.                                  | 2              |
| `e4bdd909` | `rate-formula`    | Nothing checked that the formula is read by its one key, `id = true`.                                                    | 3              |
| `9a7591fd` | `auth/email`      | The email body was checked with `toContain`, so a lost line, blank line or line break passed.                            | 4              |
| `203619b3` | `auth/email`      | No test issued an email's first-ever code, so `-Infinity` → `+Infinity` (an invalid date) passed.                        | 1              |
| `d4a7cbe2` | `deadline-buffer` | The lock was checked by call order only, so an empty SQL statement passed.                                               | 1              |
| `10ca51c4` | `deadline-buffer` | The refusal was checked by error class only, so a blank message passed.                                                  | 1              |

That is 41 mutants killed by 21 new test cases. The 42nd survivor I listed as a real gap (`rate-formula.ts` mutant 749) needed no test, see below.

#### The 13 mutants left

| Mutant                  | Where                                                                        | Why                                                                                                                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 28, 29                  | `audit-log-query.ts:56`, `from && to && from > to` → `true` / `from \|\| to` | Equivalent. A day left out is `undefined`, which is neither above nor below any text, so the presence checks only satisfy the type checker. A teammate documented the same pair in `list-query.ts:106`.                                                             |
| 150                     | `audit-logs.service.ts:57`, `stored === null` → `false`                      | Equivalent. `null` then goes to `safeValue`, which answers `null` for `null`.                                                                                                                                                                                       |
| 199                     | `audit-logs.service.ts:155`, `at > known.at` → `>=`                          | Not equivalent, but unspecified: it only matters when one person acted under two names in the very same millisecond. I did not pin an order nobody asked for.                                                                                                       |
| 648                     | `deadline-window.ts:55`, `contractStart > today` → `>=`                      | Equivalent. When the two days are equal, both branches give the same day.                                                                                                                                                                                           |
| 869, 870, 871, 877, 878 | `rate-formula.ts:172, 179`, the `{ metric, tiers: [] }` placeholders         | Equivalent. They are returned only when an error was recorded, and `checkRateFormula` then throws (`rate-formula.ts:248`), so nobody reads them.                                                                                                                    |
| 734, 735                | `rate-formula.ts:56`, `new Intl.NumberFormat('id-ID', {...})`                | False survivors. The formatter is built once when the module loads, and Stryker's Vitest runner does not reload modules between mutants, so these "static" mutants never take effect. `new Intl.NumberFormat('')` throws a RangeError, which would fail every test. |
| 749                     | `rate-formula.ts:86`, the "harus berupa angka" check → `false`               | Reported wrongly. When I apply this change by hand, 19 existing tests fail (`npx vitest run src/rate-formula`). Stryker's per-test coverage most likely did not link the `describe.each` cases to this line.                                                        |

#### What I learned from it

- **Test names lied a little.** "refuses with 400" tests proved a 400, not that the user learns _which_ filter was
  wrong. 13 of the 54 survivors were messages.
- **One example hides "every".** All tier tests used a single tier, so `some` and `every` looked the same.
- **Order is not content.** The lock test proved the lock ran first but not that it locked anything. An empty
  statement would have let two buffer saves read the same old value.
- **It is cheap to add to the loop.** Four modules take about 4 minutes, so I can run it once per story before the
  pull request rather than on every save.

### Faster feedback while writing

- `npm run test:watch` (Vitest watch mode) reruns only the specs affected by a saved file, so RED and GREEN show
  within seconds without running all 288 files.
- `npx vitest related --run <files>` runs only the specs that import the given files. I used it for the mutation
  work: 152 files instead of 288 for `deadline-buffer`.
- `githooks/pre-push` was written by a teammate (`4f02321f`, wilsonsangpedagang). It runs the **OWASP ZAP** security
  scan, not the tests, so it does not shorten the TDD loop. It does catch security header problems before a push.

## 6. Costs and limits

- **Lines.** Two test lines per line of code (3.1). Tests are code to maintain too: when the Admin landing page
  changed, the teammate had to update pinned paths in several spec files (4.2).
- **Time.** The backend unit suite takes about 70 seconds (`npm run test:cov`: 288 files, 5014 tests). The frontend
  suite takes about 2 minutes for 314 files.
- **Flaky tests.** Running the frontend and backend suites at the same time on my laptop gave 14 failures in 11
  frontend files, 12 of them 5-second timeouts. Run alone, the frontend gave 3 failures in 2 files, and
  `content-detail-hand-in.test.tsx` passed when run on its own. Busy machines make UI tests time out.
- **A failing test on staging right now.** `frontend/src/components/invoice/invoice-table.test.tsx` fails 2 tests
  every time on `94a12376`, and Frontend CI on staging fails for the same commit (5 Dec). Two teammates' merges
  disagree: #294 renamed the rows to "Rangga Pratama · Periode 1", while `58a44fb8` still clicks on the bare name. It
  is not in my modules and I did not change it here.
- **What TDD did not catch.**
  - Database behaviour that the unit tests fake. The fractional-amount rounding (`fb95e679`) needed a real Postgres,
    and I fixed it without adding a test.
  - Race conditions. A unit test with a fake transaction can check the order of the steps, but not whether Postgres
    serializes them. Only the experiment and the e2e test against a real database showed the rate limit race (3.3).
  - Tests that run every line but check too little. Coverage was already 100%, and Stryker still found the gaps in
    section 5.

## 7. Conclusion

TDD is visible in my history as a habit, not an occasion: 214 RED and 216 GREEN commits over three months, and 98.6%
of GREEN commits have a failing test in the same module among the commits just before them (though commit times
cannot show how long each test came before its code). It produced about two lines of tests per line of code and
100% coverage in all six of my modules, and the tests let 16 refactors and later changes by two teammates go through
without loosening a single assertion of mine. The clearest defect catches came from tests that run against a real
Postgres: the missing row-level security on `deadline_buffer` (a teammate's test) and the rate limit race; the unit
tests, which fake the database, missed the integer rounding. Mutation testing showed that 100% coverage still left 54
changes no test noticed. 21 new test cases raised the score from 93.91% to 98.65%, and every mutant left is accounted
for.

## Appendix A: scripts

The scripts used above are kept outside the repository; their logic is shown here so the numbers can be reproduced.

**`red-before-green.mjs <repo> <ref> <author-email>`**: reads the author's non-merge commits with
`git log --name-only`. For each `[GREEN]` commit, it takes the author's previous 10 commits from
`git rev-list --author=<email> --no-merges -n 10 <green>^` and passes if one is `[RED]` and touched a test file
(`.spec.ts`, `.test.ts(x)`, `.e2e-spec.ts`) in the same module. The module is the folder, cut to `backend/src/<x>` or
to four levels on the frontend. A RED touching `backend/test/` matches any backend module.

**`cov-by-module.cjs <coverage-summary.json> <prefix>...`**: adds up `covered` and `total` for statements, branches,
functions and lines over every file in Vitest's `json-summary` whose path contains the prefix.

**`mutation-by-module.cjs <mutation.json>`**: counts Stryker's mutants by status for each module folder. The score is
Stryker's own: (killed + timeout) / (killed + timeout + survived + no coverage).

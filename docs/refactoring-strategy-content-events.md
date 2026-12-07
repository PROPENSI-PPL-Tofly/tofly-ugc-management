# Refactoring: content event validation, from a switch to one Strategy per event type

Branch `improvement/refactor-content-event-strategy`, based on `origin/staging` at `94a12376`.
Area: PBI-6, content event history (`backend/src/contents/content-event-history.service.ts`).
Author: EvelynOct.

## 1. Summary

Adding a content event type used to mean 4 separate edits to the service, one of them inside a
function with cognitive complexity 34. It now takes 2 one-line additions and no edit to any existing
function. If the second line is forgotten, the code does not compile; before, the event was stored
with its data unchecked.

## 2. Why refactor at all

Fowler defines refactoring as changing the structure of code without changing what it does, so
that the next change is cheaper and safer. Nothing a user or the API sees changes here. What
changes is how much has to be touched, and how much can be forgotten, the next time someone adds an
event.

## 3. The smell

Every change to a content (scheduled, draft submitted, revision requested, approved, link submitted
or replaced, creator comment) is stored as an event. `ContentEventHistoryService.record()` checks
the event before it is stored. I wrote it in October for PBI-6 (`9585f585`, `b023330b`), and Bastian
added `Link Replaced` to it later (`3beeafa2`).

The data check was one `switch` on the event type, inside one long function:

```ts
// assertContentEventInput, before (excerpt)
const validEventType = CONTENT_EVENT_TYPES.includes(input.event_type as ContentEventType);
...
} else if (validEventType) {
  switch (input.event_type as ContentEventType) {
    case 'Draft Submitted':
      if (typeof eventData.version !== 'number' || !Number.isInteger(eventData.version) || eventData.version <= 0) {
        errors.version = 'Harus berupa bilangan bulat positif';
      }
      if (!isNonblankString(eventData.link)) errors.link = 'Wajib diisi';
      break;
    case 'Revision Requested': ...
    case 'Link Submitted': ...
    case 'Link Replaced': ...
    case 'Creator Comment': ...
    case 'Scheduled':
    case 'Draft Approved':
      break;
  }
}
```

Fowler calls this **Switch Statements**: behaviour chosen by asking "which kind is this?", here
with the same list of kinds kept in several places. It came with a **Long Method**.

| Evidence | Number | How it was measured |
|---|---|---|
| Cognitive complexity of `assertContentEventInput` | **34** (Sonar's default limit is 15) | `eslint-plugin-sonarjs` 3.0.7, rule `cognitive-complexity`, threshold 0, on `origin/staging` |
| Places in the file that name each event type | **4**: the `ContentEventType` union, the `ContentEventInput` union, the `CONTENT_EVENT_TYPES` list, the `switch` | `grep -c "'Link Replaced'"`, comments excluded |
| `case` labels on the event type | 7 | `grep -c "case '"` |
| Edits when `Link Replaced` was added (`3beeafa2`, Bastian, 30 Oct) | 4 places in the service, plus `stored-history.ts` and `content-detail.ts`: 3 files, +75/−12 | `git show --stat 3beeafa2` |
| Duplicated blocks | 0 | jscpd 4.3.0, `--min-tokens 50` and `20` |

What makes it risky, not only long: nothing tied the 4 places together. I tried it on the old code
(section 4). A developer who adds a type to the unions and the list but forgets the `case` gets code
that **compiles**, passes every existing test, and stores the new event with its data unchecked.

## 4. Why here and why now

No ticket adding an event type is planned right now, so the change experiment below uses a
realistic example: a `Content Cancelled` event that must carry a nonblank `reason`. The "why now"
comes from the real history: the last new type (`Link Replaced`) needed 4 edits in this service, and
event types keep arriving as the content flow grows (PBI-6, then PBI-38's link replacement). The
cost of the old shape is paid every time.

**Change experiment, before** (a throwaway worktree on `origin/staging`, the new type plus two tests,
then `git diff --stat` without the spec):

```
backend/src/contents/content-event-history.service.ts | 12 ++++++++++--
1 file changed, 10 insertions(+), 2 deletions(-)        4 separate hunks
```

The four edits were the `ContentEventType` union, the `ContentEventInput` union, the
`CONTENT_EVENT_TYPES` list, and a new `case` inside `assertContentEventInput`, an existing function
with complexity 34. With the `case` removed again, `tsc` still passed and only the new "rejects a
blank reason" test failed.

## 5. Why this pattern

**Strategy** (Gang of Four, behavioural): a family of interchangeable algorithms behind one
interface, picked at run time by the code that uses them, which then never asks which one it has.
Here the family is "how an event type judges its data", and the type picks the rule. This is
Fowler's **Replace Conditional with Polymorphism**, done with functions in a typed record rather
than classes. Each rule is one function, and a class per type would add nothing.

| Role | Here | File |
|---|---|---|
| Strategy interface | `type EventDataRule = (data) => Record<string, string>` (the fields that are wrong, and why) | `content-event-history.service.ts` |
| Concrete strategies | `draftSubmitted`, `anyData`, and `nonblank('link')`, `nonblank('revision_note')`, `nonblank('comment')`, `nonblank('link', 'platform', 'previous_link')` | same file |
| Choosing the strategy | `EVENT_DATA_RULES`, one entry per type, `satisfies Record<ContentEventType, EventDataRule>` | same file |
| Context | `assertContentEventInput`, which checks the common fields and then asks `EVENT_DATA_RULES[type]` | same file |

The `satisfies` line is what makes the pattern fit here and not just look tidy. The record must
have exactly one rule per type, and the type list is derived from the event shapes, so a missing
rule is a compile error.

| Alternative | Why it falls short |
|---|---|
| Leave it | Complexity 34, 4 places per type, and a forgotten `case` still compiles |
| Extract each `case` into its own function, keep the `switch` | Lowers the complexity, but each type is still named in 4 places and the forgotten `case` still compiles |
| An exhaustive `switch` with a `never` check in `default` | Catches a forgotten `case`, but keeps the type list, the second union and the long function. It still takes 4 edits |
| A validation library (zod, class-validator) per event | A new dependency and a different error format. The 422 body the frontend reads would have to be rebuilt, which is a behaviour change, not a refactoring |
| One class per event type | The same Strategy with more ceremony: each rule is one line or one small function |

## 6. How behaviour was kept

1. **Characterization tests first.** Stryker on the old code killed 137 of 162 mutants (84.6%). The
   25 survivors showed the tests checked *that* a bad event was refused, never *what* the refusal
   said. So `3b4969ed` pins the exact 422 body: the message, every field named and its text, the
   data of an unsupported type left unjudged, and `Scheduled`/`Draft Approved` taking any data
   object. Stryker then killed 157 of 162 (96.9%); the 5 left are equivalent mutants (section 7).
2. **The `switch` becomes the strategies** (`bb92ae98`).
3. **Pin one more case before the next step** (`4a967709`): `'toString'`, `'constructor'` and `7`
   are refused as types. This matters because step 4 looks types up in an object. The test passed
   on the code before step 4.
4. **The type list comes from the rules** (`8ff50e02`): `Object.hasOwn(EVENT_DATA_RULES, type)`
   replaces `CONTENT_EVENT_TYPES.includes(type)`.
5. **`ContentEventType` is derived** (`6bcf4618`) from `ContentEventInput['event_type']`, so the
   names are written once.

Every step compiled and kept every test green. **0 assertions changed**:
`git diff origin/staging..HEAD -- '*.spec.ts'` has 167 added lines and 0 removed or changed.

Checks on the finished branch (7 Dec 2026, `backend/`; e2e against a disposable Postgres 17
prepared as CI prepares it):

| Check | Result |
|---|---|
| `npm run lint` | passes |
| `npm run test:cov` | 288 files, 5033 tests passed; 100% statements, branches, functions and lines (the service was at 100% before as well) |
| `npm run build` | passes |
| `npm run test:e2e` | 734 passed, 19 skipped, including `creator-comment.e2e-spec.ts`, which stores real content events. `seed-profiles.e2e-spec.ts` could not run because it calls `psql`, which is not installed on my machine; CI runs it |
| The service's own spec | 41 tests before, 56 after (15 added, none changed) |

## 7. Proof

| Measure | Before (`origin/staging`) | After (this branch) |
|---|---|---|
| Cognitive complexity of `assertContentEventInput` | 34 | **11** |
| Cognitive complexity, whole file (sum of functions) | 37 | 18 |
| Lines in the service | 219 | 215 |
| `switch` / `case` labels on the event type | 1 / 7 | 0 / 0 |
| Places in the service naming one event type | 4 | **2** (its shape and its rule) |
| Duplicated blocks (jscpd, 50 and 20 tokens) | 0 | 0 |
| Mutation score (Stryker 10.0.0, this file) | 84.6% (137/162) with the old tests; 96.9% (157/162) once pinned | 97.9% (138/141) |
| Surviving mutants that are not equivalent | 20 with the old tests, 0 once pinned | 0 |
| **Adding `Content Cancelled`**: files / hunks / lines | 1 / 4 / +10 −2 | 1 / **2** / **+3 −1** |
| Existing functions edited to add it | 1 (`assertContentEventInput`) | **0** |
| Forgetting its data rule | compiles; blank reason stored | **does not compile** (`TS1360 … Property '"Content Cancelled"' is missing`) |

The equivalent mutants, so the scores are read correctly:

- **Before (5):** `else if (validEventType)` → `true` (an unknown type matches no `case` anyway);
  `typeof version !== 'number'` → `false` (`Number.isInteger` already refuses non-numbers); three on
  the empty `Scheduled`/`Draft Approved` cases.
- **After (3):** the same `typeof version` one; `anyData` returning `undefined` instead of `{}`
  (`Object.assign` ignores both); and `typeof event_type === 'string'` → `true` (`Object.hasOwn`
  already answers false for `7`).

Structure before and after:

```mermaid
flowchart LR
  subgraph Before
    A1[record] --> B1[assertContentEventInput, complexity 34]
    B1 --> C1{switch on event_type, 7 cases}
    L1[CONTENT_EVENT_TYPES list] -.must match.- C1
    U1[ContentEventType union] -.must match.- L1
  end
  subgraph After
    A2[record] --> B2[assertContentEventInput, complexity 11]
    B2 --> R2["EVENT_DATA_RULES[type](data)"]
    R2 --> S1[draftSubmitted]
    R2 --> S2["nonblank(...)"]
    R2 --> S3[anyData]
    I2[ContentEventInput shapes] -->|derives ContentEventType, checked by satisfies| R2
  end
```

## 8. Costs and limits

- **Indirection.** Finding what `Link Replaced` checks now means reading `EVENT_DATA_RULES`,
  where before it meant reading a `case`. The record sits right above the function, in the same
  file, so it is one scroll away.
- **No new files**, but there are a few new names (`EventDataRule`, `nonblank`, `anyData`,
  `draftSubmitted`).
- **It does not reach the reading side.** `stored-history.ts` and `content-detail.ts` (Bastian's)
  still decide by event type how each event reads in the timeline. `Link Replaced` touched them
  too. Changing them is not this PR: they are his files, and other branches work near them.
- **`Scheduled` and `Draft Approved` still take any data object.** That was true before; the
  refactoring keeps it, and a test now says so. Whether they should refuse extra fields is a
  question for a behaviour change, not this PR.
- **The example is an example.** `Content Cancelled` is not a planned ticket; it stands for "the
  next event type".

## 9. Questions to expect

**Why refactor code that works?**
It works today, but the next change to it was expensive (4 edits, one inside a complexity-34
function) and could fail silently (a forgotten `case` compiled). Refactoring changes neither what
it does nor what a user sees. It lowers the cost of the next change.

**Why this code?**
It had the highest cognitive complexity of any function I wrote (34; the next was 15). It is my
code (201 of its 219 lines). The only other open branch that touches it is my own
`improvement/static-analysis`, which drops `export` from three of its types. Whichever PR merges
second resolves that small conflict.

**Why Strategy and not just smaller functions?**
Smaller functions fix the complexity but not the 4 places or the silent forgetting. With one rule
per type in a record the compiler checks, both are fixed.

**Isn't a record of functions just a lookup table?**
It is how Strategy is written when each strategy is one function. The roles are the same: one
interface (`EventDataRule`), interchangeable rules, and a context that never asks which one it has.

**How do you know nothing broke?**
Before touching the code I pinned the exact refusals. That raised Stryker from 84.6% to 96.9%, and
every surviving mutant was equivalent. All tests passed after each of the 3 steps with 0 assertions
changed, and the full unit and e2e suites passed at the end.

**Is it over-engineering?**
It added no file, no class and no dependency, and the service got shorter (219 → 215 lines). It
would be over-engineering if there were only two types or they never changed. There are seven, and
the last one cost 4 edits.

**What would you do next?**
Bring the reading side (`stored-history.ts`) to the same pattern with its owner, so a new event
type is added in one place for both writing and reading.

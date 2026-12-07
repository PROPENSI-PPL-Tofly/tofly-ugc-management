# Refactoring: invoice money bodies, from two copies to one Template Method

Branch `improvement/refactor-invoice-validation-template-method`, based on `origin/staging` at
`94a12376`.
Area: PBI-12 (manual adjustments, `backend/src/invoices/manual-adjustment.ts`) and PBI-32 / SCRUM-317
(line corrections, `backend/src/invoices/line-correction.ts`).
Author: EvelynOct. Refactors Shaney's line-correction.ts (written under git name szoyaf); she's been asked to review. (381 of its 391 lines are hers.)

## 1. Summary

Two validators checked an admin's invoice money body in the same six steps, copied line for line.
They now share one `check` in a base class, and each keeps only what really differs: what a valid
amount is, and the wording of its refusal. Every response is unchanged, and no existing test line
changed.

Measured on these two validators only:

- duplicated code between them: 2 blocks (9 + 16 lines) → **0**;
- cognitive complexity: 10 + 10 → 9 for the shared steps, plus 2 + 2 for the amount steps;
- adding an illustrative rule to a shared step (a reason may not contain a link): 2 files and
  2 places (+4) → **1 file, 1 place (+2)**.

What this does not show: no past commit ever had to make one shared change in both files
(section 4). The three files are also 34 lines longer than the two were (section 8).

## 2. Why refactor at all

Fowler defines refactoring as changing the structure of code without changing what it does, so
that the next change is cheaper and safer. Nothing an admin, a creator or the API sees changes here.
What changes is how many copies of a rule exist, and so how many places the next rule has to go.

## 3. The smell

An admin moves a finalized invoice's money in two ways. A **manual adjustment** (PBI-12, which I
wrote in October, `4f5ddff1`) adds or takes off an amount with a reason. A **line correction**
(PBI-32, written by Shaney on 29 Nov, `f92763d7`) sets a penalty or bonus line to a new amount
with a reason. Both bodies are checked at the boundary before anything is stored.

`checkLineCorrection` was written "as an adjustment's", as its own comment says, and it is the same
function with two things changed:

| Step | `checkManualAdjustment` | `checkLineCorrection` |
|---|---|---|
| 1. The body is an object, else a 422 naming `body` | same | same (other wording) |
| 2. No field but `amount` and `reason` ("Field ini tidak dapat dikirim") | same | same |
| 3. **The amount** | whole rupiah, not 0, at most Rp10.000.000 either way | whole rupiah, 0 or more, at most Rp10.000.000 |
| 4. The reason: required, at most 500 characters | same | same |
| 5. Every error at once, in one 422 | "Data penyesuaian tidak valid" | "Data koreksi tidak valid" |
| 6. Return the amount and the trimmed reason | same | same |

Fowler calls this **Duplicated Code**: the same structure in two places, so a change to it has to
be found and made twice.

| Evidence (`origin/staging`) | Number | How it was measured |
|---|---|---|
| Duplicated blocks between the two files | 2 (lines 19–28 ↔ 113–121, and 36–51 ↔ 125–140); jscpd's duplicated-lines count is 23 | jscpd 4.3.0, `--min-tokens 50` |
| Same, at a finer grain | 3 blocks (adds the 6-line `invalid()`); 28 duplicated lines | jscpd, `--min-tokens 20` |
| Cognitive complexity | `checkManualAdjustment` 10, `checkLineCorrection` 10 | `eslint-plugin-sonarjs` 3.0.7, `cognitive-complexity`, threshold 0 |
| Coverage | 100% statements, branches, functions and lines in both files | Vitest v8 coverage, the two specs |

The complexity is not high: Sonar's limit is 15. This case is about the copy, not a long method.

## 4. Why here and why now

**The history, stated plainly.** I looked for a commit where one validation change had to be made
in both files. **None exists.** No commit touches both files. Every change since the copy was made
was in a step that stays per-file after this refactoring:

| Commit | What it changed | Which step | Would this refactoring have saved an edit? |
|---|---|---|---|
| `f92763d7` (szoyaf, 29 Nov) | Created `checkLineCorrection` by copying the adjustment's six steps | all | It is the copy itself |
| `7a82d9d4` (Bastian, 30 Nov) | "Jumlah" → "Nominal" in the adjustment's two amount messages. `line-correction.ts` already said "Nominal" | 3, the amount (per-file) | No |
| `122ab4a0` (Bastian, 30 Nov) | Two new refusals in `correctLine` (same amount as now, back to the system amount) | not the body check | No |
| `f00abe65`, `2426fda6` (Bastian, 20 Oct) | Whole rupiah and the Rp10.000.000 cap, before line corrections existed | 3, the amount | No (one file then) |

So the reason for doing it now is not a cost already paid. The copy is a week old, every shared
step is still identical in both files, and nothing has drifted yet. This is the cheapest moment to
merge them. The longer two copies of "a reason is required and at most 500 characters" live apart,
the more likely one gets a rule the other misses.

**Change experiment (illustrative).** No ticket asks for a new rule, so the example is made up but
realistic: *a reason may not contain a link*. A reason is shown to the creator on their invoice,
so a link there could be used to send them somewhere. I added it, with the same two tests, to the
code before and after the refactoring, each in a throwaway worktree. The tests failed first (RED),
then all 905 `src/invoices` tests passed and `tsc` was clean. Results without the specs:

| | Before | After |
|---|---|---|
| Files changed | 2 (`manual-adjustment.ts`, `line-correction.ts`) | 1 (`amount-reason-body.ts`) |
| Places (hunks) | 2 | 1 |
| Lines | +4 | +2 |
| Rule added to one file only | compiles. Only the line-correction test written for this experiment noticed, and without it line corrections would have taken links silently | not possible: there is one place |

This is the scope of the claim. A rule for **one** body's amount (step 3) is one edit in one file
both before and after, so this refactoring does not make that kind of change cheaper.

## 5. Why this pattern

**Template Method** (Gang of Four, behavioural): a base class defines the steps of an algorithm in
a fixed order, in one method, and leaves some steps to subclasses. A subclass changes those steps
and nothing else; it cannot reorder or skip the others. The refactoring that gets there is Fowler's
**Form Template Method**: two methods doing similar steps in the same order become one method in a
superclass, with the differing steps as methods the subclasses override.

| Role | Here | File |
|---|---|---|
| Abstract class | `AmountReasonBody` | `amount-reason-body.ts` (new) |
| Template method | `check(body)`: object → no server-owned field → amount → reason → every error at once → trimmed result | same |
| Primitive operation (each subclass must supply it) | `amountError(amount)`: what is wrong with the amount, or `undefined` | both subclasses |
| Value a subclass fills in | `refusal`: the 422's message, also the error for a body that is not an object | both subclasses |
| Concrete class 1 | `ManualAdjustmentBody`: whole rupiah, not 0, at most Rp10.000.000 either way | `manual-adjustment.ts` |
| Concrete class 2 | `LineCorrectionBody`: whole rupiah, 0 or more, at most Rp10.000.000 | `line-correction.ts` |
| Clients (unchanged) | `checkManualAdjustment(body)`, `checkLineCorrection(body)`, called by `invoices.controller.ts` | same files |

**Why Template Method and not Strategy again.** Case 1 (content events) and PBI-24.2 (the KPI
cards) use Strategy, and the difference is real, not a label:

- **What varies.** In Strategy the *whole* algorithm is swapped: each event type's rule decides
  everything about its data. Here *one step inside one shared algorithm* varies, and the other five
  steps must stay the same for both bodies.
- **Who holds the sequence.** In Strategy the context only delegates, and the strategies share no
  steps. Here the base class holds the sequence and calls back into the subclass for one step. That
  "don't call us, we'll call you" shape is Template Method.
- **When it is chosen.** A Strategy is picked per call (case 1 picks a rule by the event's type at
  run time). Here the variant is fixed by which kind of body is being checked: each function always
  uses the same subclass, and nobody picks or swaps it.
- **What a variant may change.** A Strategy may do anything behind its interface. A subclass here
  may change the amount step and the wording, and nothing else.

| Alternative | Why it falls short |
|---|---|
| Leave it | Two copies of five steps. The next shared rule has to be made twice, and nothing fails if it isn't |
| Extract only the reason check into a helper | Removes one copy, but leaves the object check, the field check, the error collection and the return copied |
| One function with an `amountError` callback and a message parameter | It behaves the same, but it is Strategy in function form: any caller can pass any amount rule. The two kinds of body are fixed, each owns its amount rule and its wording together, and a subclass says that in one place |
| A validation library (zod, class-validator) | A new dependency and a different error format. The 422 body the frontend reads would change, which is a behaviour change, not a refactoring |

## 6. How behaviour was kept

1. **Were characterization tests needed?** Before the refactoring, Stryker 10.0.0 killed every
   mutant in both validators and in `line-correction.ts`'s `invalid()`: 136 of 136 (4 more are
   ignored by an existing `Stryker disable` comment, an equivalent mutant Bastian marked in
   `2426fda6`). Every message-string mutant was killed, so the existing specs already check *which*
   error comes back, word for word, not only that a body is refused. **No `[TEST]` pinning commit
   was needed, so there isn't one**: the "after pinning" score is the same as "before".
2. **The base class, with the adjustment as its first subclass** (`78ed4e7e`, PBI-12).
3. **The line correction as the second subclass** (`19b81e77`, SCRUM-317). `correctLine`'s own
   refusals still call `invalid()`, which now asks the subclass, so they keep the same message.

All tests passed after each step. **0 existing test lines changed or removed**: the branch adds
no test lines either, because the existing ones already pinned every response.
`git diff origin/staging..HEAD -- '*.spec.ts'` is empty.

Checks on the finished branch (7 Dec 2026, `backend/`; e2e against a disposable Postgres 17
prepared as CI prepares it):

| Check | Result |
|---|---|
| `npm run lint`, `npm run build` | pass |
| `npm run test:cov` | 288 files, 5014 tests passed; 100% statements, branches, functions and lines, `amount-reason-body.ts` included |
| `npm run test:e2e` | 734 passed, 19 skipped, including `invoices.e2e-spec.ts`, which sends adjustment bodies through the API. `seed-profiles.e2e-spec.ts` could not run because it calls `psql`, which is not installed on my machine, so CI is the first place it runs on this branch. It runs the deploy seeding and never calls these validators |
| The two specs | 89 tests before, 89 after, unchanged |

## 7. Proof

| Measure (the two validators) | Before (`origin/staging`) | After (this branch) |
|---|---|---|
| Duplicated blocks (jscpd, 50 tokens) | 2 (23 duplicated lines) | **0** |
| Duplicated blocks (jscpd, 20 tokens) | 3 (28 duplicated lines) | **0** |
| Cognitive complexity | 10 + 10 | 9 (`check`) + 2 + 2 (the amount steps) |
| Copies of each shared step | 2 | **1** |
| Mutation score (Stryker 10.0.0) **before pinning** | 100% (136/136; 4 ignored) | n/a |
| Mutation score **after pinning** | no pinning was needed, so the same 100% (136/136) | n/a |
| Mutation score **after refactoring** | n/a | 100% (92/92; 4 ignored) |
| Coverage of these files | 100% | 100%, the new base class included |
| **Adding a rule to a shared step** (illustrative): files / places / lines | 2 / 2 / +4 | **1 / 1 / +2** |
| Adding a rule to one body's amount step | 1 file, 1 place | 1 file, 1 place (no gain) |
| Lines: `manual-adjustment.ts` + `line-correction.ts` (+ `amount-reason-body.ts`) | 56 + 391 = 447 | 38 + 379 + 64 = 481 |

There are fewer mutants after (92) than before (136) because each shared step now exists once, so
Stryker mutates it once instead of twice.

```mermaid
classDiagram
  class AmountReasonBody {
    <<abstract>>
    #refusal: string
    +check(body) AmountAndReason
    #amountError(amount)* string | undefined
    +invalid(errors) UnprocessableEntityException
  }
  class ManualAdjustmentBody {
    #refusal = "Data penyesuaian tidak valid"
    #amountError(amount): whole, not 0, |amount| ≤ Rp10.000.000
  }
  class LineCorrectionBody {
    #refusal = "Data koreksi tidak valid"
    #amountError(amount): whole, ≥ 0, ≤ Rp10.000.000
  }
  AmountReasonBody <|-- ManualAdjustmentBody
  AmountReasonBody <|-- LineCorrectionBody
  checkManualAdjustment ..> ManualAdjustmentBody
  checkLineCorrection ..> LineCorrectionBody
```

## 8. Costs and limits

- **No past cost to point to.** Section 4 says it plainly: no commit had to make one shared change
  twice. This refactoring prevents a cost; it does not repay one.
- **More lines, not fewer.** The three files are 34 lines longer than the two were (481 vs 447),
  because the class, its comments and two small subclasses cost more lines than the copy did. The
  gain is one copy of each shared step, not a shorter file.
- **A shared step now changes both bodies.** That is the point, but it also means a rule meant for
  only one body must not go into `check`. It belongs in that body's `amountError`, or a new step.
- **TypeScript has no `final`.** A subclass could override `check` and break the fixed sequence.
  The doc comment on `AmountReasonBody` says not to. The two subclasses are not exported, so no
  other module can call or extend them; `AmountReasonBody` itself is exported, because both files
  need it.
- **Inheritance is not new here.** The invoices module already uses an abstract base class with
  subclasses (`FrozenInvoiceState` in `invoice-lifecycle.ts`) and one class per invoice component,
  so two small subclasses follow its existing style.
- **One formatting nit left as it was.** Prettier would rewrap one long message in `correctLine`
  (Bastian's line). It was already like that on `staging`, and I format only my own lines.

## 9. Questions to expect

**Why refactor code that works and has never cost a double edit?**
Because the two copies are still identical. Merging them now costs two small commits; once they
drift, someone has to decide which differences were intended first. Section 4 does not claim a
cost that history does not show.

**Why not Strategy, like the content events?**
Strategy swaps a whole algorithm. Here one step inside an algorithm that must stay the same is
swapped, and the base class holds the order. Section 5 lists four concrete differences.

**Isn't one function with a callback simpler?**
It is about as short, and it would behave the same. But the two bodies are not interchangeable
options a caller picks from: each one owns an amount rule and its wording together. A subclass per
body says that, and it is exactly the shape Fowler's mechanics for this smell produce.

**Why did you change Shaney's file?**
The copy is half hers, so it cannot be merged without touching her file. Refactors Shaney's line-correction.ts (written under git name szoyaf); she's been asked to review.
Her part of the change is small: `checkLineCorrection` keeps its name, signature and every message, and
`correctLine`'s refusals are worded as before.

**How do you know nothing broke?**
The existing tests already killed every Stryker mutant, so they pin every response word for word.
They all passed after each step, unchanged, and Stryker still kills every mutant after the
refactoring. The full unit and e2e suites passed at the end (section 6).

**What would you do next?**
Nothing in these two files. A third invoice money body (another kind of adjustment, say) would be
a third subclass with its own `amountError`.

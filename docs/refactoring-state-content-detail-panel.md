# Refactoring: the Content Detail panel's modes as State

`frontend/src/components/content-detail/content-detail-panel.tsx`, the mode decisions only.

## In short

- **Adding a mode: 8 of 10 edits changed existing conditions → 0.** In the sixth-mode experiment (section 6), the old panel needed 8 scattered conditions edited (the guard, its title and message, Ubah/Hapus, actions, commands, Tutup, the 409). After the refactoring none change: the new mode is one object plus the wiring both versions need.
- **Pinned first.** 4 `[TEST]` commits that only add tests before the refactoring, plus one after it for two answers of `panel-mode.ts` the panel never asks; no existing assertion changed. Mutants of the mode decisions killed: **16 / 28 before the pins → 28 / 30 with them → 27 / 28 after the refactoring** (section 4). Every survivor is a change no screen can reach.
- **No change in the app.** One deliberate difference in the component: impossible combinations of modes can no longer be represented (section 3).

## 1. The smell

Besides showing a content, the panel can be in one of four modes: an admin's note form (Minta Revisi or Tolak), a creator's hand-in (draft, video links, or one link changed from its card), the inline edit form, and the delete question. These were four separate flags (`form`, `handingIn`, `editing`, `askingDelete`), read in 11 places that each had to know about every mode:

| Place | Before |
|---|---|
| Discard guard | `(formOpen && (note.trim() !== "" \|\| attached)) \|\| (handingIn !== null && handInDirty)` |
| Its title and message | `handingIn ? … : …` (twice) |
| Ubah / Hapus | `editWindow && !editing && !formOpen` |
| Touchpoint actions, commands | `formOpen \|\| handingIn ? null : …` (twice) |
| Foot slot | `handingIn ? <div ref={setFooterSlot}/> : null` |
| Tutup | `showClose && !formOpen && !handingIn` |
| Edit form | `editWindow && editing` |
| Delete question | `loaded && askingDelete` |
| 409 on a decision | `setForm(null); … setEditing(false)` |

Smells (Fowler): **Switch Statements** spread over the render (the same mode test repeated in many places) and **Shotgun Surgery** when a mode is added. The history shows it:

- `90936718` (kingfrog711, SCRUM-244) added the edit mode and touched the Ubah guard, Tutup, actions and commands.
- `77fed80a` (Kania Almyra) added the hand-in mode and edited 6 of these places: the guard, its title and message, actions, the foot slot and commands.
- `3fa9d12e` (Bastian) turned the form from a boolean into revise/reject; `96c71522` (Bastian) added the discard guard.

## 2. The pattern

**State** (GoF). `panel-mode.ts` holds one object per mode (`VIEWING`, `noteFormFor(kind)`, `handInFor(kind)`, `EDITING`, `ASKING_DELETE`). Each one answers the panel's questions itself: `offersManage`, `showsStepButtons`, `lendsFoot`, `showsEditForm`, `asksDelete`, `discard` (the wording), `holdsUnsentWork(work)` and `afterConflict()`. The panel holds one `mode` state and asks it. It isn't Strategy: the object stands for what the panel is doing right now and is swapped on every transition (Ubah, Batal, a 409, a sent hand-in), rather than being an algorithm chosen once by a caller. The panel's commands were already a Command (`actionsFor` → `PanelCommand[]`); this refactoring doesn't touch them.

Steps, one commit each: move the mode types into `panel-mode.ts`; replace the four flags with one mode state (*Replace Type Code with State*); move each decision into the modes (*Replace Conditional with Polymorphism*).

## 3. Impossible combinations can no longer be represented

The four flags could be on together; one mode can't. That is the one deliberate difference, and it is in the component only. **Nothing changes in the app**, because no screen can reach a stacked state:

- **Edit form + note form.** The panel offers Ubah and Hapus only while the API sends an edit window. The backend sends one only for Scheduled content with no draft: `backend/src/contents/content-edit.ts:169` (`changeRefusal`, used by `editWindow` at `:207`), pinned in `content-edit.spec.ts:290–302` (closed for pending, every draft status, and once a draft exists). A note form opens only for a pending proposal or a draft waiting on the admin: `frontend/src/lib/panel-actions.ts:159` and `:179`. The two can't hold for the same content.
- **Hand-in + an admin mode.** A hand-in opens only for `role === "creator"`, and the edit window is read only for `role === "admin"`, both in the panel itself.
- **Anything under the delete question.** The question is a `Modal`: a full-screen backdrop (`frontend/src/components/ui/modal.tsx:176`, `fixed inset-0`), and Tab and Escape work only in the top dialog (`modal.tsx:120–145`). Nothing under it can be pressed or tabbed to.

jsdom ignores the backdrop, so a test *could* press Ubah under the delete question. I checked that none does: with a temporary probe in the panel that logged any render with two flags on, the whole frontend suite (6172 tests) logged none. A deliberately stacked test logged at once, which confirms the probe worked.

## 4. Pinned first

Behaviour was pinned before any change, in 4 `[TEST]` commits that only add tests. No existing assertion changed. They include the case you might expect a refactoring to "fix": **closing with an unsaved edit does not ask** (`content-detail-edit.test.tsx`). `EDITING.holdsUnsentWork` returns false to keep it.

Stryker 10 doesn't run on the frontend's Vitest 5: it reported every mutant as surviving, while the same change applied by hand failed 14 tests. So I used a scripted probe instead: hand-written mutants of the mode decisions, each applied alone and run against the panel's three test files. These numbers can't be compared with Stryker scores.

| Mutants of the mode decisions | Killed |
|---|---|
| Before, existing tests | 16 / 28 |
| Before, with the pins | 28 / 30, the 28 first mutants plus 2 for the hand-in wording (the 2 left can't be reached: an admin is never offered hand-in commands, and a touchpoint's own `actions` remove the commands, so no note form opens beside them) |
| After, on `panel-mode.ts` | 27 / 28 (the 1 left can't be reached: a creator never sends a decision, so no 409 arrives during a hand-in) |

Two pins use a payload the API never sends (an edit window beside a pending proposal or a draft). They open one mode at a time, and their comments say the payload is hypothetical. Each is kept because it is the only test that kills its mutant, on the old code and on the new: without "takes Ubah and Hapus out of the header while a note form is open", a note form that offers Ubah and Hapus survives; without "closes the edit form when a decision taken beside it gets a 409", an edit form that stays open after a 409 survives.

Coverage (full frontend suite, `--testTimeout=20000`): `content-detail-panel.tsx` 100% lines (204/204) and branches (227/227); `panel-mode.ts` 100% lines, branches and functions. Two of its answers, `afterConflict` for the delete question and for a hand-in, are never asked by the panel: Hapus sets the mode back to viewing before it sends, and a creator never sends a decision (the same unreachable case as the surviving mutant). `panel-mode.test.ts` calls them directly, pinning that both modes stay as they are, as the old flags did.

## 5. Numbers

| | Before | After |
|---|---|---|
| `ContentDetailPanel` cognitive complexity (sonarjs) | 135 | 129 |
| Mode state | 4 flags | 1 `mode` |
| Places testing mode flags | 11 | 0 (each reads one property of `mode`) |
| Lines (panel + `panel-mode.ts`) | 1086 | 1078 + 149 |

The complexity drop is small: most of the panel's 135 comes from loading, decisions and the form fields, which this refactoring leaves alone.

## 6. Change experiment: a sixth mode

An illustrative "rescheduling" mode: hides Ubah/Hapus and the foot's buttons, asks before closing in its own words, closes on a 409. It was built on both versions and thrown away.

| | Before | After |
|---|---|---|
| Files / places / lines | 1 / 10 / +14 −7 | 2 / 10 / +20 −2 |
| Existing mode decisions edited | 8 (guard, title, message, Ubah, actions, commands, Tutup, 409) | 0 |

It is no shorter. The gain is where the change goes. Before, a new mode meant finding and editing 8 scattered conditions, and missing one shows the wrong button with no error. After, the new mode is one object that states each answer in one place. The rest is wiring that both versions need: the state for its unsent input, the form, and the button that opens it. One caveat: the defaults in `AT_REST` mean a forgotten member falls back to "at rest" rather than failing to compile.

## 7. Authors

The panel is shared work. By `git blame` on `staging`: wilsonsangpedagang 282 lines, Bastian 249, satria 172, kingfrog711 167, Kania Almyra 154, maharanianindya 52, EvelynOct 10.

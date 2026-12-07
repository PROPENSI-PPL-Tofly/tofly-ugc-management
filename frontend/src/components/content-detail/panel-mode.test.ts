import { ASKING_DELETE, handInFor, VIEWING } from "./panel-mode";

// The panel only asks a mode where a 409 leaves it while a note form or the edit form is open: Hapus
// goes back to viewing before it sends, and a creator never sends a decision. These two answers
// keep what the old flags did (a 409 left the delete question and a hand-in as they were), so they
// are pinned here directly.
describe("where a 409 leaves each mode", () => {
  it("keeps the delete question as it is", () => {
    expect(ASKING_DELETE.afterConflict()).toBe(ASKING_DELETE);
  });

  it("keeps a hand-in open, the same one", () => {
    const draft = handInFor("submit_draft");

    expect(draft.afterConflict()).toBe(draft);
    expect(draft.afterConflict().handIn).toBe("submit_draft");
  });

  it("leaves viewing as it is", () => {
    expect(VIEWING.afterConflict()).toBe(VIEWING);
  });
});

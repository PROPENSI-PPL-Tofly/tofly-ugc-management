// The box the revision note's editor is drawn in, apart from the editor itself so the form can
// hold the same box while Tiptap loads without downloading Tiptap to draw it.
export const NOTE_FRAME =
  "rounded-(--radius-control) border border-rule bg-surface";

// The height of an empty editor with its toolbar, so nothing under the box moves when it fills in.
export const NOTE_PENDING = `${NOTE_FRAME} min-h-[190px]`;

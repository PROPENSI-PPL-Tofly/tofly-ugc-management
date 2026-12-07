import type { MyTaskAction } from "@/lib/my-tasks";
import type { VideoPlatform } from "@/lib/video-links";

// The two decisions that start with a form rather than a request: what the form asks for, and
// which footer command opened it (so focus can go back to it on Batal).
export type FormKind = "revise" | "reject";

/**
 * Which hand-in a creator has open in the panel: the draft's two forms, the first video links, or
 * one platform's link changed (or added) from its card once the content is sent.
 */
export type LinkEdit = `link:${VideoPlatform}`;
export type HandInKind = MyTaskAction | LinkEdit;

export function isLinkEdit(kind: HandInKind): kind is LinkEdit {
  return kind.startsWith("link:");
}

/**
 * What the panel is doing beside showing the content: one mode at a time. A note form, a hand-in,
 * the edit form and the delete question used to be four flags, which could say two at once; the
 * app never shows two, and now the panel cannot hold two either.
 */
export type PanelMode =
  | { readonly kind: "viewing" }
  | { readonly kind: "noteForm"; readonly form: FormKind }
  | { readonly kind: "handingIn"; readonly handIn: HandInKind }
  | { readonly kind: "editing" }
  | { readonly kind: "askingDelete" };

export const VIEWING: PanelMode = { kind: "viewing" };
export const EDITING: PanelMode = { kind: "editing" };
export const ASKING_DELETE: PanelMode = { kind: "askingDelete" };

export function noteFormFor(form: FormKind): PanelMode {
  return { kind: "noteForm", form };
}

export function handInFor(handIn: HandInKind): PanelMode {
  return { kind: "handingIn", handIn };
}

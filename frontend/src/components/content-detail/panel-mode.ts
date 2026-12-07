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

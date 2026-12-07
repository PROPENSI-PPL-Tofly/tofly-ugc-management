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

/** What closing the panel could throw away; each mode reads only its own part. */
export interface UnsentWork {
  /** The note form's words. */
  note: string;
  /** Whether the note holds a screenshot, or one on its way. */
  attached: boolean;
  /** Whether the open hand-in holds typing. */
  handInDirty: boolean;
}

/** The question asked before closing throws work away. */
export interface DiscardWording {
  readonly title: string;
  readonly message: string;
}

const DISCARD_NOTE: DiscardWording = {
  title: "Buang catatan revisi?",
  message: "Catatan dan gambar yang belum terkirim akan hilang.",
};

const DISCARD_HAND_IN: DiscardWording = {
  title: "Batalkan pengiriman?",
  message: "Data yang sudah diisi akan hilang.",
};

/**
 * What the panel is doing beside showing the content: one mode at a time (State pattern). A note
 * form, a hand-in, the edit form and the delete question used to be four flags, read in a dozen
 * places that each had to know every mode; the app never shows two at once, and now the panel
 * cannot hold two either. Each mode answers for itself what the panel shows around it, so a new
 * mode is one object here rather than a condition added in each of those places.
 */
export interface PanelMode {
  readonly kind: "viewing" | "noteForm" | "handingIn" | "editing" | "askingDelete";
  /** The open note form, or null. */
  readonly form: FormKind | null;
  /** The open hand-in, or null. */
  readonly handIn: HandInKind | null;
  /** Ubah and Hapus in the header, while the API sends an edit window. */
  readonly offersManage: boolean;
  /** The touchpoint's actions, the step's commands and Tutup in the foot. */
  readonly showsStepButtons: boolean;
  /** An empty slot in the foot, which the open hand-in fills with its own Batal and send button. */
  readonly lendsFoot: boolean;
  /** The inline edit form, while the API sends an edit window. */
  readonly showsEditForm: boolean;
  /** The delete question over the panel. */
  readonly asksDelete: boolean;
  /** The question asked before closing throws this mode's work away. */
  readonly discard: DiscardWording;
  /** Whether closing now would lose something, so the panel asks first. */
  holdsUnsentWork(work: UnsentWork): boolean;
  /** The mode a 409 on a decision leaves: someone else already moved the content on. */
  afterConflict(): PanelMode;
}

// What a mode does unless it says otherwise: nothing open, nothing to lose, every button in place.
const AT_REST = {
  form: null,
  handIn: null,
  offersManage: true,
  showsStepButtons: true,
  lendsFoot: false,
  showsEditForm: false,
  asksDelete: false,
  // Never asked: closing asks only while something could be lost.
  discard: DISCARD_NOTE,
  holdsUnsentWork: () => false,
} as const;

export const VIEWING: PanelMode = { ...AT_REST, kind: "viewing", afterConflict: () => VIEWING };

/**
 * PBI-25: the inline edit form. An unsaved edit is not guarded: closing the panel never asks
 * (pinned in content-detail-edit.test.tsx). A 409 closes it, as it closes a note form.
 */
export const EDITING: PanelMode = {
  ...AT_REST,
  kind: "editing",
  offersManage: false,
  showsEditForm: true,
  afterConflict: () => VIEWING,
};

/**
 * PBI-25: the delete question. It is a dialog over the panel, whose header and foot stay as they
 * were under its backdrop; Hapus closes it before the delete is sent.
 */
export const ASKING_DELETE: PanelMode = {
  ...AT_REST,
  kind: "askingDelete",
  asksDelete: true,
  afterConflict: () => ASKING_DELETE,
};

/**
 * An admin's note form: Minta Revisi's required note or Tolak's optional reason. Its own Batal and
 * send button take the foot, and a 409 closes it, since there is nothing left to decide.
 */
export function noteFormFor(form: FormKind): PanelMode {
  return {
    ...AT_REST,
    kind: "noteForm",
    form,
    offersManage: false,
    showsStepButtons: false,
    holdsUnsentWork: ({ note, attached }) => note.trim() !== "" || attached,
    afterConflict: () => VIEWING,
  };
}

/**
 * A creator's hand-in: a draft, the first video links, or one link changed from its card. It lends
 * the foot a slot for its own buttons, and stays open on a 409, which only answers an admin's
 * decision. Ubah and Hapus are the admin's, so the header has none to hide.
 */
export function handInFor(handIn: HandInKind): PanelMode {
  const mode: PanelMode = {
    ...AT_REST,
    kind: "handingIn",
    handIn,
    offersManage: false,
    showsStepButtons: false,
    lendsFoot: true,
    discard: DISCARD_HAND_IN,
    holdsUnsentWork: ({ handInDirty }) => handInDirty,
    afterConflict: () => mode,
  };
  return mode;
}

"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ContentTags } from "@/components/contents/content-tags";
import { Button } from "@/components/ui/button";
import { CharLimit } from "@/components/ui/char-limit";
import { CreatorLink } from "@/components/ui/creator-link";
import { PlatformIcon } from "@/components/ui/platform-icon";
import { PLATFORM_LABELS, type ContentLink } from "@/lib/platform-links";
import { LinkPerformanceSection } from "./link-performance-section";
import { RevisionNoteField } from "@/components/revision-note/revision-note-field";
import { screenshotUploader } from "@/lib/revision-note-images-api";
import type { ScreenshotUploader } from "@/lib/revision-note-uploads";
import { EditForm, ManageButtons } from "./content-manage";
import { RevisionNote } from "./revision-note";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useDiscardGuard } from "@/components/ui/use-discard-guard";
import { useToast } from "@/components/ui/toast";
import {
  deleteContent,
  deleteMessage,
  updateContent,
  type ContentManagePorts,
} from "@/lib/content-edit";
import { REQUIRED_MARK } from "@/components/ui/form-classes";
import { FollowUpForm } from "./follow-up-form";
import { DraftHandIn, VideoLinksHandIn } from "./hand-in";
import type { DraftSubmitter } from "@/lib/draft-submission";
import type { VideoLinksSaver } from "@/lib/video-links-api";
import type { MyTaskAction } from "@/lib/my-tasks";
import type { VideoPlatform } from "@/lib/video-links";
import { FollowUpList } from "./follow-up-list";
import { LoadError } from "@/components/ui/load-error";
import { Modal } from "@/components/ui/modal";
import { Pill, StatusDot } from "@/components/ui/pill";
import { CONTENT_TYPE_LABELS, CONTENT_TYPE_TONES, contentStatusDisplay } from "@/lib/content-labels";
import {
  ContentDetailError,
  describeJourney,
  fetchContentDetail,
  latestRevisionEventId,
  type ContentDetail,
  type ContentDetailLoader,
  type DetailEventType,
  type FollowUp,
  type JourneyStep,
} from "@/lib/content-detail";
import { DecisionError } from "@/lib/decisions";
import { approveSubmission, reviseSubmission } from "@/lib/draft-review-actions";
import { addFollowUp, withFollowUp } from "@/lib/follow-ups";
import { daysUntil, formatDate, formatDaysLeft, formatTimestamp } from "@/lib/format";
import {
  actionsFor,
  submitRejection,
  submitRevision,
  type PanelActionKind,
  type PanelActionPorts,
  type PanelCommand,
} from "@/lib/panel-actions";
import { approveProposal, rejectProposal } from "@/lib/proposal-actions";
import type { Role } from "@/lib/session";

/** The API's limit on a revision note (backend revise-submission.ts). */
export const MAX_REVISION_NOTE_LENGTH = 1000;

/** A decision the panel can send, named for the touchpoint that confirms it. */
export type Decision =
  | "approve"
  | "revise"
  | "approve_proposal"
  | "reject_proposal"
  | "delete_content";

/** How each decision is confirmed once the panel has closed; the touchpoint shows it. */
export const DECISION_CONFIRMATIONS: Record<Decision, string> = {
  approve: "Draft di-approve. Kreator bisa kirim link video.",
  revise: "Permintaan revisi terkirim ke kreator.",
  approve_proposal: "Pengajuan disetujui. Konten masuk jadwal kreator.",
  reject_proposal: "Pengajuan ditolak dan dihapus.",
  // PBI-25 AC 6-8: the content is gone, so the panel closes and the table loses the row.
  delete_content: "Konten dihapus.",
};

/** The API's limit on a rejection reason (backend proposal-review.ts). */
export const MAX_REJECT_REASON_LENGTH = 1000;

/** Shown in the header until there is a content name to show instead. */
const DEFAULT_TITLE = "Detail Konten";

// One state at a time: a loaded detail and an error can never be on screen together.
type LoadState =
  | { kind: "loading" }
  | { kind: "loaded"; detail: ContentDetail }
  | { kind: "not_found" }
  | { kind: "failed" };

/**
 * A follow-up the admin just added, put on the detail on screen. A panel that is no longer showing
 * a loaded detail by the time the answer comes keeps what it shows; the next read brings it.
 */
export function withAddedFollowUp(current: LoadState, followUp: FollowUp): LoadState {
  return current.kind === "loaded" ? { kind: "loaded", detail: withFollowUp(current.detail, followUp) } : current;
}

/** A brief longer than this is cut, with the rest one press away. */
const BRIEF_PREVIEW_LENGTH = 160;

/** From this many days before the deadline on, the countdown is shown as a warning. */
const DUE_SOON_DAYS = 1;

type WaitingOn = ContentDetail["waitingOn"];

const ROLE_LABELS: Record<"admin" | "creator" | "system", string> = {
  admin: "Admin",
  creator: "Kreator",
  system: "Sistem",
};

/** The step's waiting side reads the same however the status spells it. */
const WAITING_LABELS: Record<"admin" | "creator", string> = {
  admin: "Menunggu Admin",
  creator: "Menunggu kreator",
};

// The current step takes the colour the status dots use for the same situation: brand blue
// while the admin's decision is awaited, amber while the work is back with the creator, green
// once nothing is left to do.
const STEP_TONES: Record<"admin" | "creator" | "done", { card: string; label: string }> = {
  admin: { card: "border-accent bg-accent-wash", label: "text-accent-deep" },
  creator: { card: "border-amber bg-amber-wash", label: "text-amber-ink" },
  done: { card: "border-green bg-green-wash", label: "text-green-ink" },
};

// The two decisions that start with a form rather than a request: what the form asks for, and
// which footer command opened it (so focus can go back to it on Batal).
type FormKind = "revise" | "reject";

interface FormSpec {
  label: string;
  placeholder: string;
  required: boolean;
  /** What a required field says once it is left empty; why Kirim stays unavailable. */
  missingMessage?: string;
  max: number;
  decision: Decision;
  opener: PanelActionKind;
}

const FORMS: Record<FormKind, FormSpec> = {
  revise: {
    label: "Catatan revisi untuk creator",
    placeholder: "mis. Warna kurang kontras, mohon perbaiki bagian intro...",
    required: true,
    missingMessage: "Catatan revisi wajib diisi sebelum dikirim.",
    max: MAX_REVISION_NOTE_LENGTH,
    decision: "revise",
    opener: "revise",
  },
  // The reason is optional (PRD 3.10): rejecting with an empty form is allowed.
  reject: {
    label: "Alasan penolakan (opsional)",
    placeholder: "mis. Belum sesuai rencana kampanye bulan ini...",
    required: false,
    max: MAX_REJECT_REASON_LENGTH,
    decision: "reject_proposal",
    opener: "reject_proposal",
  },
};

/** The footer commands that only open a form; every other command sends its decision. */
const OPENS_FORM: ReadonlySet<PanelActionKind> = new Set<PanelActionKind>([
  "revise",
  "reject_proposal",
  // A creator's hand-ins open in the panel too (a host that brings its own handler still gets one call).
  "submit_draft",
  "resubmit_draft",
  "submit_video",
  // PBI-14 (14.3): it opens the host's confirmation; the host sends it and reads the list again.
  "cancel_proposal",
]);

/**
 * Which hand-in a creator has open in the panel: the draft's two forms, the first video links, or
 * one platform's link changed (or added) from its card once the content is sent.
 */
type LinkEdit = `link:${VideoPlatform}`;
type HandInKind = MyTaskAction | LinkEdit;

function isLinkEdit(kind: HandInKind): kind is LinkEdit {
  return kind.startsWith("link:");
}

/** How each hand-in is confirmed in the panel, which stays open on the content it changed. */
const HAND_IN_CONFIRMATIONS: Record<MyTaskAction | "link", string> = {
  submit_draft: "Draft terkirim. Admin akan meninjaunya.",
  resubmit_draft: "Draft terkirim. Admin akan meninjaunya.",
  submit_video: "Link video terkirim. Konten ini selesai.",
  link: "Link video diperbarui.",
};

/** Where the admin reads the step differently from the creator: their own decision is due. */
const ADMIN_STEP_TEXT: Partial<Record<ContentDetail["status"], string>> = {
  pending:
    "Kreator mengajukan konten ini. Setujui untuk menjadwalkannya, atau tolak untuk menghapusnya.",
};

/** One line of context under the waiting side, per status. */
const STEP_TEXT: Record<ContentDetail["status"], string> = {
  pending: "Pengajuan sedang ditinjau Admin.",
  scheduled: "Kreator belum kirim draft.",
  draft_review: "Draft sedang ditinjau Admin.",
  draft_revision: "Menunggu draft revisi dari kreator.",
  draft_approved: "Menunggu link video final.",
  link_submitted: "Link video sudah dikirim.",
};

// The dot beside each event, always next to its title so colour is never the only signal. It
// takes the tone of the status the event led to, as the status dots do: neutral once scheduled,
// brand blue for a draft waiting on the admin, amber for one sent back, green from approval on.
// Red is left to a missed deadline, which the Overdue tag carries.
const EVENT_DOTS: Record<DetailEventType, string> = {
  scheduled: "bg-muted ring-muted",
  draft_submitted: "bg-accent ring-accent",
  revision_requested: "bg-amber ring-amber",
  // Still the same round sent back to the creator.
  revision_followup_added: "bg-amber ring-amber",
  draft_approved: "bg-green ring-green",
  // An approved proposal lands in Scheduled; a comment changes no status at all.
  proposal_approved: "bg-muted ring-muted",
  auto_scheduled: "bg-muted ring-muted",
  creator_comment: "bg-muted ring-muted",
  // Numbers typed in move no status either.
  performance_entered: "bg-muted ring-muted",
  performance_replaced: "bg-muted ring-muted",
  link_submitted: "bg-green ring-green",
  // An edit moves no status either.
  content_updated: "bg-muted ring-muted",
};

const SECTION_LABEL = "mb-2 text-[11px] font-bold uppercase tracking-wider text-muted";

// One row of the timeline: the dot in a narrow first column, and a line drawn from under it
// to the next row, left off the last row.
const TIMELINE_ROW =
  "relative grid grid-cols-[13px_1fr] gap-3 pb-5 before:absolute before:bottom-0 before:left-[6px] before:top-4 before:w-px before:bg-rule last:pb-0 last:before:hidden";

// A filled disc with a gap and a ring of its own colour, so it reads as a marker on the line.
const DOT = "mt-[3px] size-[13px] rounded-full border-2 border-surface ring-[1.5px]";

/**
 * The note form opens from a click on Minta Revisi, so focus follows the admin into it.
 * Module-level so its identity is stable: React calls it once when the field mounts
 * rather than on every render, which would pull focus back from the form's own buttons.
 */
function focusOnMount(element: HTMLTextAreaElement | null) {
  element?.focus();
}

/**
 * Red once the deadline has passed, amber from the day before it. A
 * pending proposal is not assigned work yet, so its deadline warns about nothing, the same
 * way it never carries the Overdue tag.
 */
function dueTone(status: ContentDetail["status"], days: number | null): string {
  if (status === "pending" || days === null) return "";
  if (days < 0) return "text-red-ink";
  return days <= DUE_SOON_DAYS ? "text-amber-ink" : "";
}

function HeaderMeta({ detail, now }: Readonly<{ detail: ContentDetail; now?: Date }>) {
  // A finished or closed content has no countdown left, however its deadline compares to today.
  // The days are counted once, so the label and its colour can never disagree across midnight.
  const finished = detail.status === "link_submitted" || Boolean(detail.closedAt);
  const days = daysUntil(detail.deadline, now);
  const status = contentStatusDisplay(detail);

  // Two lines rather than one long row: what the content is, then when it is due.
  return (
    <>
      <div data-meta-row className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1.5">
        <Pill tone={CONTENT_TYPE_TONES[detail.type]}>{CONTENT_TYPE_LABELS[detail.type]}</Pill>
        <StatusDot tone={status.tone}>{status.label}</StatusDot>
        <ContentTags tags={detail.tags} />
      </div>

      <p data-meta-row className="basis-full">
        Deadline <b className="font-semibold text-ink">{formatDate(detail.deadline)}</b>
        {finished ? null : (
          <>
            {" "}(
            <span data-testid="deadline-due" className={`font-semibold ${dueTone(detail.status, days)}`}>
              {formatDaysLeft(days)}
            </span>
            )
          </>
        )}
      </p>
    </>
  );
}

/** The content's submitted links, one row per platform (AC 11): the mark, the link, the date. */
function Links({ links }: Readonly<{ links: readonly ContentLink[] }>) {
  return (
    <section aria-label="Tautan video">
      <h3 className={SECTION_LABEL}>Tautan video</h3>
      <ul className="flex flex-col gap-2">
        {links.map((link) => (
          <li key={link.url} className="flex items-center gap-2 text-[13px]">
            {link.platform ? <PlatformIcon platform={link.platform} /> : null}
            <CreatorLink
              link={link.url}
              label={link.platform ? PLATFORM_LABELS[link.platform] : "Link"}
              look="chip"
            />
            <time dateTime={link.submittedAt} className="text-xs text-muted">
              {formatDate(link.submittedAt)}
            </time>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Brief({ brief }: Readonly<{ brief: string }>) {
  const [expanded, setExpanded] = useState(false);
  // By character, not by UTF-16 unit, so an emoji at the cut is kept whole or left out.
  const characters = Array.from(brief);
  const long = characters.length > BRIEF_PREVIEW_LENGTH;
  const shown =
    long && !expanded ? `${characters.slice(0, BRIEF_PREVIEW_LENGTH).join("")}…` : brief;

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h3 className={SECTION_LABEL}>Brief</h3>

        {long ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="mb-2 cursor-pointer rounded-(--radius-control) border-none bg-transparent p-0 text-xs font-semibold text-accent-deep hover:underline"
          >
            {expanded ? "Ringkas" : "Selengkapnya"}
          </button>
        ) : null}
      </div>

      <p className="whitespace-pre-line text-[13.5px] leading-relaxed text-ink-2">{shown}</p>
    </section>
  );
}

function JourneyItem({ step, children }: Readonly<{ step: JourneyStep; children?: ReactNode }>) {
  const { event } = step;
  const role = ROLE_LABELS[event.actor.role];
  const link = event.payload?.link;
  // A revision request's time sits in its note box, beside who wrote it, not on the title line.
  const timeInNote = event.type === "revision_requested" && step.noteBy !== null;
  const time = (
    <time dateTime={event.at} className="text-[11.5px] font-normal text-muted">
      {formatTimestamp(event.at)}
    </time>
  );

  return (
    <li className={TIMELINE_ROW}>
      <span aria-hidden="true" data-timeline-dot="" className={`${DOT} ${EVENT_DOTS[event.type]}`} />

      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold">
          <span data-step-title="">{step.title}</span>
          {timeInNote ? null : time}
        </p>

        <p data-step-actor="" className="mt-0.5 text-[11.5px] text-muted">
          {event.actor.name ? `${event.actor.name} · ${role}` : role}
        </p>

        {step.changes.length > 0 ? (
          <ul
            data-step-changes=""
            aria-label={event.type === "content_updated" ? "Perubahan konten" : "Perubahan angka"}
            className="mt-1 text-[11.5px] text-muted"
          >
            {step.changes.map((change) => (
              <li key={change} className="tabular-nums">
                {change}
              </li>
            ))}
          </ul>
        ) : null}

        {link && step.linkLabel ? (
          <div className="mt-2">
            <CreatorLink link={link} label={step.linkLabel} look="chip" />
          </div>
        ) : null}

        {step.noteBy ? (
          <blockquote className="mt-2 rounded-r-(--radius-control) border-l-2 border-rule bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed">
            <span className="mb-0.5 flex flex-wrap items-baseline gap-x-2 text-[11px] font-semibold text-muted">
              <span>{step.noteBy}</span>
              {timeInNote ? time : null}
            </span>
            <RevisionNote
              note={event.payload?.note}
              noteHtml={event.payload?.noteHtml}
              images={event.payload?.images}
            />
          </blockquote>
        ) : null}

        {children}
      </div>
    </li>
  );
}

function Journey({
  steps,
  under,
}: Readonly<{
  steps: JourneyStep[];
  /** What a step shows under its note, e.g. the latest revision's follow-ups. */
  under?: (step: JourneyStep) => ReactNode;
}>) {
  if (steps.length === 0) {
    return <p className="text-xs text-muted">Belum ada riwayat.</p>;
  }

  return (
    <ol aria-label="Riwayat konten">
      {steps.map((step) => (
        <JourneyItem key={step.event.id} step={step}>
          {under?.(step)}
        </JourneyItem>
      ))}
    </ol>
  );
}

/** The step the content is waiting on; the revision form and a refusal show inside it. */
function CurrentStep({
  status,
  waitingOn,
  role,
  children,
}: Readonly<{
  status: ContentDetail["status"];
  waitingOn: WaitingOn;
  role: Role;
  children?: ReactNode;
}>) {
  const tone = STEP_TONES[waitingOn ?? "done"];
  // Undefined for a status newer than this build, which then simply has no line of context.
  const text: string | undefined =
    (role === "admin" ? ADMIN_STEP_TEXT[status] : undefined) ?? STEP_TEXT[status];

  return (
    <div
      data-testid="current-step"
      className={`mb-5 rounded-(--radius-panel) border p-3.5 ${tone.card}`}
    >
      <p className={`text-[11px] font-bold uppercase tracking-wider ${tone.label}`}>
        {waitingOn === null ? "Selesai" : WAITING_LABELS[waitingOn]}
      </p>

      {text ? (
        <p data-testid="step-text" className="mt-1 text-[13px] text-ink-2">
          {text}
        </p>
      ) : null}

      {children}
    </div>
  );
}

function StatusMessage({
  state,
  onRetry,
}: Readonly<{ state: Exclude<LoadState, { kind: "loaded" }>; onRetry: () => void }>) {
  if (state.kind === "loading") {
    return (
      <p className="py-6 text-center text-[13px] text-muted">Memuat konten...</p>
    );
  }

  if (state.kind === "not_found") {
    return (
      <p className="py-6 text-center text-[13px] text-red-ink">Konten tidak ditemukan.</p>
    );
  }

  return <LoadError title="Detail konten gagal dimuat" onRetry={onRetry} />;
}

/**
 * The Content Detail panel: one view of a content item's journey and its next step,
 * opened from every touchpoint with the same content (PBI 6). It is a sheet docked to the
 * right: the header names the content, its type, status, tags and deadline; under it the
 * brief, the step it is waiting on, and the journey as a timeline. The step's actions are
 * the commands `actionsFor` chose for the caller's role; an `actions` slot replaces
 * them entirely when the touchpoint brings its own.
 *
 * A decision that goes through refreshes the page and reports upward through
 * `onDecided`; one that fails stays right here with the backend's reason and the
 * typed note, so the admin can retry without reopening anything.
 */
export function ContentDetailPanel({
  contentId,
  role,
  onClose,
  actions,
  onDecided,
  onEdited,
  showClose = true,
  load = fetchContentDetail,
  ports = {},
  manage = {},
  now,
  uploader,
  handIn: handInPorts = {},
}: Readonly<{
  contentId: string;
  role: Role;
  onClose: () => void;
  /** Replaces the role-based commands entirely, when the touchpoint brings its own. */
  actions?: ReactNode;
  /** Called after a successful decision, naming it, so the caller can close and confirm. */
  onDecided?: (decision: Decision) => void;
  /**
   * Called after a saved edit (PBI-25), with the panel still open, so a touchpoint that keeps
   * what it read in the browser can read it again; a server-rendered list refreshes on its own.
   */
  onEdited?: () => void;
  /** False while the revision form offers its own way back (Batal). */
  showClose?: boolean;
  /** Where the detail comes from; the API by default, a stub in tests. */
  load?: ContentDetailLoader;
  ports?: PanelActionPorts;
  /** Where an edit and a delete go (PBI-25); the API by default, stubs in tests. */
  manage?: Partial<ContentManagePorts>;
  /** The moment "today" is read from; the current one by default, a fixed one in tests. */
  now?: Date;
  /**
   * Where the revision note's screenshots go (PBI-34, 34.2); 34.1's routes for the draft under
   * review by default, a stub in tests.
   */
  uploader?: ScreenshotUploader;
  /** Where a creator's draft and links go; the API by default, stubs in tests. */
  handIn?: Partial<{ submitDraft: DraftSubmitter; saveLinks: VideoLinksSaver }>;
}>) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [pending, setPending] = useState<Decision | null>(null);
  const [form, setForm] = useState<FormKind | null>(null);
  const formOpen = form !== null;
  const [note, setNote] = useState("");
  // PBI-34, 34.2: the revision note's formatting as 34.1 takes it, and whether a screenshot is
  // still uploading, which holds Kirim Revisi back (AC 5).
  const [noteHtml, setNoteHtml] = useState<string | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  // Screenshots taken or on their way: an unsent note is more than its words.
  const [attached, setAttached] = useState(false);
  // The ids of the screenshots uploaded so far, which Kirim Revisi sends with the note (AC 3, 8).
  const [imageIds, setImageIds] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Batal unmounts the textarea that held focus; the button that opened the form takes it back
  // when it remounts, so a keyboard user is not dropped to the top of the page.
  const [cancelled, setCancelled] = useState<FormKind | null>(null);
  // Whether the admin has left the note field, so a required note is not flagged while it is
  // still being started.
  const [noteLeft, setNoteLeft] = useState(false);
  const countId = useId();
  const missingId = useId();
  const busy = pending !== null;
  const [attempt, setAttempt] = useState(0);
  // A creator's hand-in open in the panel, and whether it holds typing that closing would lose.
  const [handingIn, setHandingIn] = useState<HandInKind | null>(null);
  const [handInDirty, setHandInDirty] = useState(false);
  // The panel's foot, where an open hand-in puts its own Batal and send button.
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null);
  // PBI-25: the inline edit form, and the delete question, each open on its own.
  const [editing, setEditing] = useState(false);
  const [askingDelete, setAskingDelete] = useState(false);
  const { show: confirm, toast } = useToast();

  // Read through a ref, so a parent that passes a fresh loader function on every render does
  // not make the effect below fetch again each time.
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  }, [load]);

  // No reset on contentId here: the caller keys this component by content, so a
  // different item is a fresh mount starting from "loading".
  useEffect(() => {
    // Closing the panel or retrying cancels the request nobody is waiting for any more.
    const controller = new AbortController();

    loader
      .current(contentId, role, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) setState({ kind: "loaded", detail });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        // A 400 is an id that cannot name any content (a mistyped or crafted ?content= link):
        // retrying cannot fix it, so it reads the same as one that names nothing.
        const notFound =
          caught instanceof ContentDetailError && (caught.status === 404 || caught.status === 400);
        setState({ kind: notFound ? "not_found" : "failed" });
      });

    return () => {
      controller.abort();
    };
  }, [contentId, role, attempt]);

  // A re-read after a refused decision runs beside the panel's own load; unmounting cancels it.
  const reread = useRef<AbortController | null>(null);
  useEffect(() => () => reread.current?.abort(), []);

  /**
   * Reads the content again without leaving it: the last answer stays on screen until the
   * new one arrives, and a failed re-read keeps it, since the refusal already said why.
   */
  async function readAgain() {
    reread.current?.abort();
    const controller = new AbortController();
    reread.current = controller;
    try {
      const detail = await loader.current(contentId, role, controller.signal);
      if (!controller.signal.aborted) setState({ kind: "loaded", detail });
    } catch {
      // The panel keeps what it showed; the refusal message is still the useful part.
    }
  }

  function retry() {
    setState({ kind: "loading" });
    setAttempt((count) => count + 1);
  }

  const loaded = state.kind === "loaded" ? state.detail : null;
  // The submitted links, read once: an older API may send none at all.
  const sentLinks = loaded?.links ?? [];

  // One uploader per draft under review, so the field reads what 34.1 holds for it once.
  const submissionId = loaded?.latestSubmissionId ?? null;
  const revisionUploader = useMemo(
    () => uploader ?? (submissionId ? screenshotUploader(submissionId) : null),
    [uploader, submissionId],
  );

  const actionPorts: PanelActionPorts = {
    approve: ports.approve ?? approveSubmission,
    revise: ports.revise ?? reviseSubmission,
    openRevisionForm: () => {
      setError(null);
      setForm("revise");
      ports.openRevisionForm?.();
    },
    approveProposal: ports.approveProposal ?? approveProposal,
    rejectProposal: ports.rejectProposal ?? rejectProposal,
    openRejectForm: () => {
      setError(null);
      setForm("reject");
      ports.openRejectForm?.();
    },
    // A creator hands in from this panel unless the touchpoint brings its own handler.
    onCreatorAction: ports.onCreatorAction ?? (role === "creator" ? (action) => setHandingIn(action) : undefined),
    // PBI-14 (14.3): the host confirms and withdraws a pending proposal; without it, nothing shows.
    onCancelProposal: ports.onCancelProposal,
  };

  const snapshot = () => ({ busy, note, noteHtml, uploading, imageIds });

  async function decide(kind: Decision, run: () => Promise<void>) {
    setError(null);
    setPending(kind);

    try {
      await run();
      router.refresh();
      onDecided?.(kind);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Terjadi kesalahan. Coba lagi.");
      // A 409 means someone else already moved the content on: the step on screen is stale,
      // so the note form closes and the content is read again to show where it stands now.
      if (caught instanceof DecisionError && caught.status === 409) {
        setForm(null);
        setNote("");
        setNoteHtml(undefined);
        setUploading(false);
        setEditing(false);
        void readAgain();
      }
    } finally {
      setPending(null);
    }
  }

  const commands = loaded
    ? actions
        ? []
        : actionsFor({ role, detail: loaded, state: snapshot, ports: actionPorts, now })
    : [];
  // The open form's own send button: a revision needs a note, a rejection takes one if given.
  let send: PanelCommand | null = null;
  // Minta Revisi is only offered with a hand-in to revise, so the form always has one.
  if (loaded?.latestSubmissionId && form === "revise") {
    send = submitRevision({
      submissionId: loaded.latestSubmissionId,
      state: snapshot,
      ports: actionPorts,
    });
  } else if (loaded && form === "reject") {
    send = submitRejection({ contentId: loaded.id, state: snapshot, ports: actionPorts });
  }
  const formSpec = form ? FORMS[form] : null;
  // Blank counts as missing: the backend trims the note before it refuses an empty one.
  const missingNote = formSpec?.required === true && noteLeft && note.trim() === "";

  // Each revision note carries its own follow-ups, which admin and creator both read under it
  // (AC 4). Only the newest note takes more, and only from the admin while that round is still
  // open (Draft Perlu Revisi).
  const followUpTarget = loaded ? latestRevisionEventId(loaded.events) : null;
  const followUpRound =
    loaded?.status === "draft_revision" ? loaded.latestSubmissionId : null;

  function followUpsUnder(step: JourneyStep): ReactNode {
    const list = <FollowUpList followUps={step.event.payload?.followUps ?? []} />;
    if (role !== "admin" || step.event.id !== followUpTarget) return list;

    return (
      <>
        {list}
        {followUpRound ? (
          <FollowUpForm
            submissionId={followUpRound}
            add={ports.addFollowUp ?? addFollowUp}
            // The form builds the round's own uploader when the panel is given none.
            uploader={uploader}
            onAdded={(followUp) => {
              setState((current) => withAddedFollowUp(current, followUp));
              // The timeline's "Catatan susulan ditambahkan" step (AC 6) comes with the next read.
              void readAgain();
            }}
            onRoundClosed={(message) => {
              // The creator already sent a new draft: say so where the step is, and show it.
              setError(message);
              void readAgain();
            }}
          />
        ) : null}
      </>
    );
  }

  // Ubah and Hapus are the admin's, and only while the API sends a window to move the deadline in:
  // Scheduled, no draft, invoice still running (AC 1, 9). A payload from before 25.2 has none.
  const editWindow = role === "admin" && loaded?.edit ? loaded.edit : null;
  const update = manage.update ?? updateContent;
  const remove = manage.remove ?? deleteContent;


  // Every way out of the panel (✕, Escape, a press outside) asks first while a note is unsent,
  // so a stray Escape cannot throw away what the admin wrote.
  const { requestClose, confirmDialog } = useDiscardGuard({
    isDirty: (formOpen && (note.trim() !== "" || attached)) || (handingIn !== null && handInDirty),
    onDiscard: onClose,
    title: handingIn ? "Batalkan pengiriman?" : "Buang catatan revisi?",
    message: handingIn
      ? "Data yang sudah diisi akan hilang."
      : "Catatan dan gambar yang belum terkirim akan hilang.",
  });

  /**
   * A hand-in went through. The panel stays on the content: it confirms, reads the content again
   * for its new status and timeline, and the list behind it refreshes.
   */
  function handInSent(kind: HandInKind) {
    confirm(HAND_IN_CONFIRMATIONS[isLinkEdit(kind) ? "link" : kind]);
    router.refresh();
    void readAgain();
  }

  function cancelForm() {
    setCancelled(form);
    setForm(null);
    setError(null);
    setNote("");
    setNoteHtml(undefined);
    setUploading(false);
    setAttached(false);
    setImageIds([]);
    setNoteLeft(false);
  }

  return (
    <>
      <Modal
        title={(loaded && loaded.name) || DEFAULT_TITLE}
        onClose={requestClose}
        placement="side"
        eyebrow={(loaded && loaded.creatorName) || undefined}
        meta={loaded ? <HeaderMeta detail={loaded} now={now} /> : undefined}
        tools={
          editWindow && !editing && !formOpen ? (
            <ManageButtons
              onEdit={() => {
                setError(null);
                setEditing(true);
              }}
              onDelete={() => {
                setError(null);
                setAskingDelete(true);
              }}
            />
          ) : undefined
        }
        footer={
          <>
            {formOpen || handingIn ? null : actions}

            {/* An open form's own buttons take the foot, so it is never an empty bar and the send
                button stays in view however long the note grows. */}
            {send && formSpec ? (
              <>
                <Button variant="ghost" onClick={cancelForm} disabled={busy}>
                  Batal
                </Button>
                <Button
                  variant={send.variant}
                  onClick={() => {
                    void decide(formSpec.decision, async () => {
                      await send.run();
                    });
                  }}
                  disabled={!send.canRun()}
                  aria-busy={pending === formSpec.decision}
                >
                  {send.label}
                </Button>
              </>
            ) : null}

            {handingIn ? <div ref={setFooterSlot} className="flex flex-wrap justify-end gap-2" /> : null}

            {formOpen || handingIn ? null : commands.map((command) => (
              <Button
                key={command.kind}
                variant={command.variant}
                onClick={() => {
                  if (OPENS_FORM.has(command.kind)) {
                    // Opening a form is synchronous, but PanelCommand.run may answer with a
                    // promise; `void` marks the ignored answer so no lint sees a floating
                    // promise (Sonar S9383).
                    void command.run();
                    return;
                  }
                  // Every command that does not open a form is a decision of the same name.
                  void decide(command.kind as Decision, async () => {
                    await command.run();
                  });
                }}
                disabled={!command.canRun()}
                aria-busy={busy && pending === command.kind}
                autoFocus={cancelled !== null && FORMS[cancelled].opener === command.kind}
              >
                {command.label}
              </Button>
            ))}

            {showClose && !formOpen && !handingIn ? (
              <Button variant="ghost" onClick={onClose}>
                Tutup
              </Button>
            ) : null}
          </>
        }
      >
        {loaded ? (
          <div className="flex flex-col gap-5">
            {editWindow && editing ? (
              <EditForm
                detail={loaded}
                bounds={editWindow}
                creatorFirstName={loaded.creatorName.split(" ")[0]}
                update={update}
                onCancel={() => setEditing(false)}
                onSaved={() => {
                  // The panel stays on the content (as the prototype keeps it), reads it again for
                  // the new deadline, name and timeline step, and the lists behind it refresh (AC 5).
                  setEditing(false);
                  router.refresh();
                  void readAgain();
                  confirm("Konten diperbarui");
                  onEdited?.();
                }}
                onRefused={(message) => {
                  // Someone moved the content on (a draft came in, the invoice was finalized): the
                  // form closes and the content is read again, which hides Ubah and Hapus.
                  setEditing(false);
                  setError(message);
                  void readAgain();
                }}
              />
            ) : null}

            {/* Any brief that was written, Evergreen's too since an admin can add one (PBI-25 AC 2). */}
            {loaded.brief ? <Brief brief={loaded.brief} /> : null}

            {/* The submitted links, one row per platform (AC 11): the mark, the link, the date. */}
            {/* Each link's numbers and state once the API sends them (PBI-27); the plain rows before. */}
            {sentLinks.some((link) => link.performance !== undefined) ? (
              <LinkPerformanceSection
                contentId={contentId}
                links={sentLinks}
                role={role === "creator" ? "creator" : "admin"}
                creatorFirstName={loaded.creatorName.split(" ")[0]}
                onChanged={() => void readAgain()}
                // Only the creator adds or changes a link, from its card; the form opens there.
                editingLink={handingIn && isLinkEdit(handingIn) ? (handingIn.slice(5) as VideoPlatform) : null}
                onEditLink={role === "creator" ? (platform) => setHandingIn(`link:${platform}`) : undefined}
                renderLinkForm={(platform) => (
                  <VideoLinksHandIn
                    only={platform}
                    links={sentLinks}
                    saveLinks={handInPorts.saveLinks}
                    onPartlySaved={() => void readAgain()}
                    actionsTarget={footerSlot}
                    contentId={loaded.id}
                    onLeave={() => setHandingIn(null)}
                    onSent={() => handInSent(`link:${platform}`)}
                    onDirtyChange={setHandInDirty}
                  />
                )}
              />
            ) : sentLinks.length > 0 ? (
              <Links links={sentLinks} />
            ) : null}

            <section>
              <h3 className={SECTION_LABEL}>Timeline</h3>

              <CurrentStep status={loaded.status} waitingOn={loaded.waitingOn} role={role}>
              {handingIn && !isLinkEdit(handingIn) ? (
                handingIn === "submit_video" ? (
                  <VideoLinksHandIn
                    links={sentLinks}
                    saveLinks={handInPorts.saveLinks}
                    onPartlySaved={() => void readAgain()}
                    actionsTarget={footerSlot}
                    contentId={loaded.id}
                    onLeave={() => setHandingIn(null)}
                    onSent={() => handInSent(handingIn)}
                    onDirtyChange={setHandInDirty}
                  />
                ) : (
                  <DraftHandIn
                    action={handingIn}
                    submitDraft={handInPorts.submitDraft}
                    actionsTarget={footerSlot}
                    contentId={loaded.id}
                    onLeave={() => setHandingIn(null)}
                    onSent={() => handInSent(handingIn)}
                    onDirtyChange={setHandInDirty}
                  />
                )
              ) : send && formSpec ? (
                <div className="mt-3 flex w-full flex-col gap-2">
                  {error ? (
                    <p role="alert" className="text-right text-xs text-red-ink">
                      {error}
                    </p>
                  ) : null}

                  {form === "revise" && revisionUploader ? (
                    // PBI-34, 34.2: the revision note is the rich text editor with its screenshots;
                    // it keeps the textarea's label, required mark, message and focus.
                    <div className="flex flex-col gap-1 text-[13px]">
                      <span className={`font-semibold text-ink ${REQUIRED_MARK}`}>{formSpec.label}</span>
                      <RevisionNoteField
                        label={formSpec.label}
                        max={formSpec.max}
                        uploader={revisionUploader}
                        disabled={busy}
                        autoFocus
                        required
                        invalid={missingNote}
                        describedBy={missingNote ? missingId : undefined}
                        onBlur={() => setNoteLeft(true)}
                        onChange={(value) => {
                          setNote(value.text);
                          setNoteHtml(value.html);
                          setUploading(value.uploading);
                          setAttached(value.uploading || value.imageIds.length > 0);
                          setImageIds(value.imageIds);
                        }}
                      />
                    </div>
                  ) : (
                  // The optional reject reason: a revise always has a submission, so its note is the
                  // editor above, and only it is required.
                  <label className="flex flex-col gap-1 text-[13px]">
                    <span className="font-semibold text-ink">
                      {formSpec.label}
                    </span>
                    <textarea
                      ref={focusOnMount}
                      required={formSpec.required}
                      maxLength={formSpec.max}
                      aria-describedby={countId}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      onBlur={() => setNoteLeft(true)}
                      placeholder={formSpec.placeholder}
                      rows={3}
                      disabled={busy}
                      className="rounded-(--radius-control) border border-rule bg-surface px-3 py-1.5 text-[13px] text-ink"
                    />
                  </label>
                  )}
                  {missingNote ? (
                    <p id={missingId} className="text-xs text-red-ink">
                      {formSpec.missingMessage}
                    </p>
                  ) : null}
                  {/* The editor has its own counter, beside its help line. */}
                  {form === "revise" ? null : (
                    <CharLimit id={countId} length={note.length} max={formSpec.max} />
                  )}

                </div>
              ) : error ? (
                <p role="alert" className="mt-2 text-xs text-red-ink">
                  {error}
                </p>
              ) : null}
              </CurrentStep>

              <Journey steps={describeJourney(loaded.events)} under={followUpsUnder} />
            </section>
          </div>
        ) : (
          // This branch only renders while `loaded` is null, so the state is one of the
          // three that StatusMessage handles; the union cannot narrow itself through the
          // const above.
          <StatusMessage
            state={state as Exclude<LoadState, { kind: "loaded" }>}
            onRetry={retry}
          />
        )}
      </Modal>

      {confirmDialog}

      {loaded && askingDelete ? (
        <ConfirmDialog
          title="Hapus Konten Ini?"
          message={deleteMessage(loaded.type)}
          details={[
            ["Konten", loaded.name],
            ["Deadline", formatDate(loaded.deadline)],
          ]}
          confirmLabel="Hapus"
          cancelLabel="Batal"
          onConfirm={() => {
            setAskingDelete(false);
            void decide("delete_content", () => remove(loaded.id));
          }}
          onCancel={() => setAskingDelete(false)}
        />
      ) : null}

      {toast}
    </>
  );
}

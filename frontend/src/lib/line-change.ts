// Every correction and revert of a Final invoice's penalty or bonus line (PBI-32, 32.1), as the
// admin's and the creator's Aktivitas tell them (AC 8). Pure module, shared by both roles. The
// history rides on each line as `corrections`, oldest first; the creator's answer names no admin.

import type { ActivityEntry } from "./creator-invoice";
import type { BonusPlatform } from "./invoice-breakdown";
import { formatRupiah } from "./format";
import { SOCIAL_PLATFORM_LABELS } from "./social-connection";

/** One correction or revert of one line. */
export interface LineChange {
  /** Unique within the invoice: part, content, platform and place in the line's history. */
  id: string;
  part: "penalty" | "bonus";
  /** The content the line is for. */
  name: string;
  /** A bonus line's platform; null on a penalty line, which is one per content. */
  platform: BonusPlatform | null;
  action: "corrected" | "reverted";
  oldAmount: number;
  newAmount: number;
  /** Why it was corrected; null on a revert, which asks for none. */
  reason: string | null;
  /** Null in the creator's answer, which names no admin. */
  actorName: string | null;
  /** ISO instant. */
  at: string;
}

/** A line as the API sends it, with only what its history needs. */
interface RawChangedLine {
  contentId: string;
  contentName: string;
  basis: Record<string, number | string>;
  corrections?: unknown;
}

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function platformOf(line: RawChangedLine): BonusPlatform | null {
  const { platform } = line.basis;
  return platform === "instagram" || platform === "tiktok" ? platform : null;
}

/** One entry, or nothing when it is broken: a bad entry costs its line, not the page. */
function readEntry(
  raw: unknown,
  index: number,
  part: LineChange["part"],
  line: RawChangedLine,
): LineChange | [] {
  const { action, oldAmount, newAmount, reason, actorName, at } = (raw ?? {}) as Record<string, unknown>;
  const reasonOk: boolean = action === "corrected" ? typeof reason === "string" : action === "reverted" && reason === null;
  if (
    !reasonOk ||
    !isAmount(oldAmount) ||
    !isAmount(newAmount) ||
    typeof at !== "string" ||
    Number.isNaN(Date.parse(at))
  ) {
    return [];
  }
  const platform = platformOf(line);
  return {
    id: `line-${part}-${line.contentId}-${platform ?? ""}-${index}`,
    part,
    name: line.contentName,
    platform,
    action: action as LineChange["action"],
    oldAmount,
    newAmount,
    reason: reason as string | null,
    actorName: typeof actorName === "string" ? actorName : null,
    at,
  };
}

/** Every change of one part's lines, line by line, each line's oldest first. */
export function readLineChanges(part: LineChange["part"], lines: readonly RawChangedLine[]): LineChange[] {
  return lines.flatMap((line) =>
    Array.isArray(line.corrections)
      ? line.corrections.flatMap((entry, index) => readEntry(entry, index, part, line))
      : [],
  );
}

function lineName({ part, platform, name }: LineChange): string {
  if (part === "penalty") return `Penalti ${name}`;
  return platform === null ? `Bonus ${name}` : `Bonus ${SOCIAL_PLATFORM_LABELS[platform]} ${name}`;
}

/** Each change as one line of the activity, with both amounts, who and why. */
export function lineChangeEvents(changes: readonly LineChange[] = []): ActivityEntry[] {
  return changes.map((change) => {
    const admin = change.actorName ?? "Admin";
    const amounts = `${formatRupiah(change.oldAmount)} → ${formatRupiah(change.newAmount)}`;
    const text =
      change.action === "corrected"
        ? `${lineName(change)} diubah ${amounts} · ${admin}. Alasan: ${change.reason}`
        : `${lineName(change)} dikembalikan ke hitungan sistem ${amounts} · ${admin}`;
    return { kind: "event", id: change.id, text, at: change.at };
  });
}

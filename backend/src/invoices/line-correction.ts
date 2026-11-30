// PBI-32 (32.1): an admin corrects one penalty or bonus line of a Final invoice, in place on its
// frozen snapshot. A pure module, like invoice-settlement.ts: no Prisma and no clock. The line
// keeps the amount Finalize froze beside the corrected one, and every correction and revert in
// its history, so "Rincian" and "Aktivitas" can show both (AC 3, 8). Nothing is recalculated: the
// component and the totals move by the difference only (AC 5).

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  InvoiceComponentDto,
  InvoiceSnapshotDto,
} from './dto/invoice-list.dto.js';
import type { InvoiceLine, SocialPlatform } from './invoice-component.js';
import { MAX_ADJUSTMENT } from './manual-adjustment.js';
import { adjustedTotals, sumAdjustments } from './invoice-rows.js';
import { Prisma } from '@prisma/client';
import { ADMIN_ACTOR_NAME } from '../contents/content-event-actors.js';

/** The parts of the breakdown made of per-content lines an admin may correct (AC 1). */
export type CorrectableComponent = 'penalty' | 'performanceBonus';

/** +1 adds to the total, -1 subtracts, as the components' own sign says. */
const SIGN: Record<CorrectableComponent, 1 | -1> = {
  penalty: -1,
  performanceBonus: 1,
};

/** Which line: a penalty line per content, a bonus line per content and platform (AC 1). */
export interface LineKey {
  component: CorrectableComponent;
  contentId: string;
  platform?: SocialPlatform;
}

export interface LineCorrectionInput {
  /** Whole rupiah, 0 or more; 0 removes the line from the total (AC 2). */
  amount: number;
  reason: string;
}

/** The correction a line stands under now; absent on a line at its system amount. */
export interface LineCorrection {
  /** What Finalize froze; never moves, however often the line is corrected. */
  systemAmount: number;
  reason: string;
  actorId: string;
  /**
   * The admin who made it, by name else email (AC 8). Read live on the admin's and the creator's
   * reads, as an adjustment's actorName is; never stored in the snapshot.
   */
  actorName?: string;
  correctedAt: string;
}

/** One correction or revert of a line, oldest first in the line's history (AC 8). */
export interface LineCorrectionEntry {
  action: 'corrected' | 'reverted';
  oldAmount: number;
  newAmount: number;
  /** Null on a revert, which asks for a confirmation only (AC 4). */
  reason: string | null;
  actorId: string;
  /** Who, by name else email (AC 8); read live, never stored, as LineCorrection.actorName. */
  actorName?: string;
  at: string;
}

/** The snapshot fields a correction reads or moves. */
export type CorrectableSnapshot = Pick<
  InvoiceSnapshotDto,
  CorrectableComponent | 'adjustments' | 'rawTotal' | 'total' | 'floored'
>;

export interface LineChange<T extends CorrectableSnapshot> {
  snapshot: T;
  /** The line as it now stands. */
  line: InvoiceLine;
  oldAmount: number;
  newAmount: number;
}

/** Who changes the line and when; both from the server, never the body (OWASP A08). */
export interface LineChangeBy {
  actorId: string;
  at: Date;
}

const PLATFORMS: readonly SocialPlatform[] = ['instagram', 'tiktok'];

/** The platform of a bonus line's path, refused with a 400 when the app has no such platform. */
export function checkLinePlatform(value: string): SocialPlatform {
  const platform = PLATFORMS.find((known) => known === value);
  if (!platform) {
    throw new BadRequestException({
      code: 'INVALID_PLATFORM',
      message: 'Platform tidak dikenal',
    });
  }
  return platform;
}

/** Strict boundary validation, as an adjustment's: who, when and the system amount stay the server's. */
export function checkLineCorrection(body: unknown): LineCorrectionInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid({ body: 'Data koreksi tidak valid' });
  }

  const errors: Record<string, string> = {};
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (key !== 'amount' && key !== 'reason') {
      errors[key] = 'Field ini tidak dapat dikirim';
    }
  }

  const amount = input.amount;
  if (!Number.isInteger(amount) || (amount as number) < 0) {
    errors.amount = 'Nominal harus angka bulat, 0 atau lebih';
  } else if ((amount as number) > MAX_ADJUSTMENT) {
    // Checked before anything stores it: past 2^53 a number has already been rounded on parse.
    errors.amount = 'Nominal maksimal Rp10.000.000';
  }

  const reason = input.reason;
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    errors.reason = 'Alasan wajib diisi';
  } else if (Array.from(reason.trim()).length > 500) {
    errors.reason = 'Alasan maksimal 500 karakter';
  }

  if (Object.keys(errors).length > 0) throw invalid(errors);

  return { amount: amount as number, reason: (reason as string).trim() };
}

/** The line at its new amount, under a correction that keeps the first system amount (AC 2, 3). */
export function correctLine<T extends CorrectableSnapshot>(
  snapshot: T,
  key: LineKey,
  input: LineCorrectionInput,
  by: LineChangeBy,
): LineChange<T> {
  const line = findLine(snapshot, key);
  // A correction that pays the same would still mark the line and move the version the creator
  // acknowledges; and the way back to the system amount is the revert, which closes the correction.
  if (input.amount === line.amount) {
    throw invalid({ amount: 'Nominal sama dengan nominal sekarang' });
  }
  if (line.correction && input.amount === line.correction.systemAmount) {
    throw invalid({
      amount: 'Nominal ini hitungan sistem. Pakai Kembalikan ke Hitungan Sistem.',
    });
  }
  const at = by.at.toISOString();
  const corrected: InvoiceLine = {
    ...line,
    amount: input.amount,
    correction: {
      systemAmount: line.correction?.systemAmount ?? line.amount,
      reason: input.reason,
      actorId: by.actorId,
      correctedAt: at,
    },
    corrections: [
      ...(line.corrections ?? []),
      {
        action: 'corrected',
        oldAmount: line.amount,
        newAmount: input.amount,
        reason: input.reason,
        actorId: by.actorId,
        at,
      },
    ],
  };
  return replaced(snapshot, key, line, corrected);
}

/** The line back at the amount Finalize froze, its history kept (AC 4). */
export function revertLine<T extends CorrectableSnapshot>(
  snapshot: T,
  key: LineKey,
  by: LineChangeBy,
): LineChange<T> {
  const line = findLine(snapshot, key);
  if (!line.correction) {
    throw new ConflictException({
      code: 'INVOICE_LINE_NOT_CORRECTED',
      message: 'Nominal ini belum diubah Admin',
    });
  }

  const { correction, ...rest } = line;
  const reverted: InvoiceLine = {
    ...rest,
    amount: correction.systemAmount,
    corrections: [
      ...(line.corrections ?? []),
      {
        action: 'reverted',
        oldAmount: line.amount,
        newAmount: correction.systemAmount,
        reason: null,
        actorId: by.actorId,
        at: by.at.toISOString(),
      },
    ],
  };
  return replaced(snapshot, key, line, reverted);
}

/** A correction as the creator reads it: the system amount and the reason, not the admin's id. */
export type CreatorLineCorrection = Omit<LineCorrection, 'actorId'>;

/** A history entry as the creator reads it, without the admin's id. */
export type CreatorLineCorrectionEntry = Omit<LineCorrectionEntry, 'actorId'>;

export type CreatorInvoiceLine = Omit<
  InvoiceLine,
  'correction' | 'corrections'
> & {
  correction?: CreatorLineCorrection;
  corrections?: CreatorLineCorrectionEntry[];
};

export type CreatorComponentDto = Omit<InvoiceComponentDto, 'lines'> & {
  lines: CreatorInvoiceLine[];
};

/**
 * A component as the creator reads it (AC 10). The correction is named field by field, so a field
 * later added on the admin's side is not shown to the creator (OWASP A01).
 */
export function componentForCreator(
  component: InvoiceComponentDto,
): CreatorComponentDto {
  return { ...component, lines: component.lines.map(lineForCreator) };
}

function lineForCreator({
  correction,
  corrections,
  ...line
}: InvoiceLine): CreatorInvoiceLine {
  return {
    ...line,
    ...(correction && {
      correction: {
        systemAmount: correction.systemAmount,
        reason: correction.reason,
        ...(correction.actorName !== undefined && {
          actorName: correction.actorName,
        }),
        correctedAt: correction.correctedAt,
      },
    }),
    ...(corrections && {
      corrections: corrections.map(
        ({ action, oldAmount, newAmount, reason, actorName, at }) => ({
          action,
          oldAmount,
          newAmount,
          reason,
          ...(actorName !== undefined && { actorName }),
          at,
        }),
      ),
    }),
  };
}

/** The lines whose corrections a read names: one per content and platform, in both parts. */
type NameableSnapshot = Pick<InvoiceSnapshotDto, CorrectableComponent>;

const CORRECTABLE: readonly CorrectableComponent[] = [
  'penalty',
  'performanceBonus',
];

/** Every admin id behind a correction or a history entry, once each, for one names query. */
export function correctionActorIds(snapshot: NameableSnapshot): string[] {
  const ids = new Set<string>();
  for (const key of CORRECTABLE) {
    for (const line of snapshot[key].lines) {
      if (line.correction) ids.add(line.correction.actorId);
      for (const entry of line.corrections ?? []) ids.add(entry.actorId);
    }
  }
  return [...ids];
}

/**
 * The snapshot with each correction named by the account behind its id (AC 8). An id no account
 * answers for reads as Admin, as an adjustment's does. Lines nobody corrected stay the same
 * objects, and the snapshot given is never changed.
 */
export function withCorrectionNames<T extends NameableSnapshot>(
  snapshot: T,
  names: ReadonlyMap<string, string>,
): T {
  const nameOf = (id: string) => names.get(id) ?? ADMIN_ACTOR_NAME;
  const named = (line: InvoiceLine): InvoiceLine =>
    !line.correction && !line.corrections
      ? line
      : {
          ...line,
          ...(line.correction && {
            correction: {
              ...line.correction,
              actorName: nameOf(line.correction.actorId),
            },
          }),
          ...(line.corrections && {
            corrections: line.corrections.map((entry) => ({
              ...entry,
              actorName: nameOf(entry.actorId),
            })),
          }),
        };

  const result = { ...snapshot };
  for (const key of CORRECTABLE) {
    const component = snapshot[key];
    if (component.lines.some((line) => line.correction || line.corrections)) {
      result[key] = { ...component, lines: component.lines.map(named) };
    }
  }
  return result;
}

function matches(line: InvoiceLine, key: LineKey): boolean {
  if (line.contentId !== key.contentId) return false;
  // A penalty line is one per content; a bonus line is one per content and platform.
  return key.component === 'penalty'
    ? key.platform === undefined
    : key.platform !== undefined && line.basis.platform === key.platform;
}

function findLine(snapshot: CorrectableSnapshot, key: LineKey): InvoiceLine {
  const line = snapshot[key.component].lines.find((each) => matches(each, key));
  if (!line) {
    throw new NotFoundException({
      code: 'INVOICE_LINE_NOT_FOUND',
      message: 'Baris invoice tidak ditemukan',
    });
  }
  return line;
}

/**
 * The snapshot with `before` swapped for `after`. The component's amount is read from its lines;
 * the totals move by what the component moved, floored at zero as at Finalize.
 */
function replaced<T extends CorrectableSnapshot>(
  snapshot: T,
  key: LineKey,
  before: InvoiceLine,
  after: InvoiceLine,
): LineChange<T> {
  const component = snapshot[key.component];
  const lines = component.lines.map((line) => (line === before ? after : line));
  const amount = lines.reduce((sum, line) => sum + line.amount, 0);
  const updated: InvoiceComponentDto = { ...component, amount, lines };

  const adjustmentTotal = sumAdjustments(snapshot.adjustments);
  const calculated = new Prisma.Decimal(snapshot.rawTotal)
    .minus(adjustmentTotal)
    .plus(SIGN[key.component] * (amount - (component.amount ?? 0)));

  return {
    snapshot: {
      ...snapshot,
      [key.component]: updated,
      ...adjustedTotals(calculated.toNumber(), adjustmentTotal),
    },
    line: after,
    oldAmount: before.amount,
    newAmount: after.amount,
  };
}

function invalid(errors: Record<string, string>): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Data koreksi tidak valid',
    errors,
  });
}

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { InvoiceSnapshotDto } from './dto/invoice-list.dto.js';
import type { InvoiceLine } from './invoice-component.js';
import {
  checkLineCorrection,
  checkLinePlatform,
  componentForCreator,
  correctionActorIds,
  correctLine,
  revertLine,
  withCorrectionNames,
  type LineKey,
} from './line-correction.js';

/** The per-field errors of the 422 the validator throws for `body`. */
function errorsFor(body: unknown): Record<string, string> {
  try {
    checkLineCorrection(body);
  } catch (error) {
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    const response = (error as UnprocessableEntityException).getResponse();
    expect(response).toMatchObject({ message: 'Data koreksi tidak valid' });
    return (response as { errors: Record<string, string> }).errors;
  }
  return expect.unreachable('the correction must be rejected');
}

const AMOUNT_ERROR = 'Nominal harus angka bulat, 0 atau lebih';

describe('checkLineCorrection', () => {
  it.each([0, 1, 25_000, 10_000_000])(
    'accepts the whole rupiah amount %d, zero included (AC 2)',
    (amount) => {
      expect(checkLineCorrection({ amount, reason: 'Salah hitung' })).toEqual({
        amount,
        reason: 'Salah hitung',
      });
    },
  );

  it('trims the reason before it is saved', () => {
    expect(
      checkLineCorrection({ amount: 0, reason: '  Sudah izin telat  ' }),
    ).toEqual({ amount: 0, reason: 'Sudah izin telat' });
  });

  it('counts the 500-character limit in characters after trimming', () => {
    const reason = '😀'.repeat(500);

    expect(checkLineCorrection({ amount: 1, reason: ` ${reason} ` })).toEqual({
      amount: 1,
      reason,
    });
    expect(errorsFor({ amount: 1, reason: `${reason}😀` })).toEqual({
      reason: 'Alasan maksimal 500 karakter',
    });
  });

  it.each([
    ['null', null],
    ['an array', [{ amount: 1, reason: 'Koreksi' }]],
    ['a string', 'amount=1'],
    ['missing', undefined],
  ])('rejects a body that is %s', (_case, body) => {
    expect(errorsFor(body)).toEqual({ body: 'Data koreksi tidak valid' });
  });

  it.each([
    ['negative', -1],
    ['a fraction', 1.5],
    ['a string', '1000'],
    ['missing', undefined],
    ['not finite', Number.POSITIVE_INFINITY],
    ['NaN', Number.NaN],
  ])('rejects an amount that is %s', (_case, amount) => {
    expect(errorsFor({ amount, reason: 'Koreksi' })).toEqual({
      amount: AMOUNT_ERROR,
    });
  });

  it('rejects an amount above Rp10.000.000, the cap one adjustment has too', () => {
    expect(errorsFor({ amount: 10_000_001, reason: 'Koreksi' })).toEqual({
      amount: 'Nominal maksimal Rp10.000.000',
    });
  });

  it.each([
    ['missing', undefined],
    ['blank', '   '],
    ['not a string', 42],
  ])('rejects a reason that is %s (AC 2)', (_case, reason) => {
    expect(errorsFor({ amount: 0, reason })).toEqual({
      reason: 'Alasan wajib diisi',
    });
  });

  // OWASP A08: who corrected it, when and the system amount are the server's, never the body's.
  it('refuses fields the server sets itself, each by name', () => {
    expect(
      errorsFor({
        amount: 0,
        reason: 'Koreksi',
        actorId: 'someone',
        systemAmount: 1,
      }),
    ).toEqual({
      actorId: 'Field ini tidak dapat dikirim',
      systemAmount: 'Field ini tidak dapat dikirim',
    });
  });

  it('reports every bad field at once', () => {
    expect(errorsFor({ amount: -5, reason: '' })).toEqual({
      amount: AMOUNT_ERROR,
      reason: 'Alasan wajib diisi',
    });
  });
});

describe('checkLinePlatform', () => {
  it.each(['instagram', 'tiktok'] as const)('accepts %s', (platform) => {
    expect(checkLinePlatform(platform)).toBe(platform);
  });

  it.each(['youtube', 'Instagram', '', 'constructor'])(
    'refuses %j with a 400',
    (platform) => {
      expect(() => checkLinePlatform(platform)).toThrow(BadRequestException);
      try {
        checkLinePlatform(platform);
      } catch (error) {
        expect((error as BadRequestException).getResponse()).toEqual({
          code: 'INVALID_PLATFORM',
          message: 'Platform tidak dikenal',
        });
      }
    },
  );
});

const LATE = 'content-late';
const VIRAL = 'content-viral';
const ADMIN = 'admin-1';
const EARLIER = new Date('2026-11-20T03:00:00.000Z');
const NOW = new Date('2026-11-21T04:30:00.000Z');

function penaltyLine(overrides: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    contentId: LATE,
    contentName: 'Review Serum',
    amount: 30_000,
    basis: { daysLate: 3, chargedDays: 3, perDay: 10_000, handedIn: 'yes' },
    ...overrides,
  };
}

function bonusLine(
  platform: 'instagram' | 'tiktok',
  amount: number,
): InvoiceLine {
  return {
    contentId: VIRAL,
    contentName: 'Unboxing',
    amount,
    basis: { platform, metric: 'views', value: 12_000, tier: 1 },
  };
}

/** Fixed rate 1.000.000 + bonus 150.000 − penalty 30.000 + adjustment 20.000 = 1.140.000. */
function snapshot(
  overrides: Partial<InvoiceSnapshotDto> = {},
): InvoiceSnapshotDto {
  return {
    fixedRate: { amount: 1_000_000, status: 'calculated', lines: [] },
    additionalContent: { amount: 0, status: 'calculated', lines: [] },
    performanceBonus: {
      amount: 150_000,
      status: 'calculated',
      lines: [bonusLine('instagram', 100_000), bonusLine('tiktok', 50_000)],
    },
    penalty: { amount: 30_000, status: 'calculated', lines: [penaltyLine()] },
    adjustments: [
      {
        id: 'adj-1',
        amount: 20_000,
        reason: 'Ongkir',
        actorId: ADMIN,
        createdAt: EARLIER.toISOString(),
      },
    ],
    rawTotal: 1_140_000,
    total: 1_140_000,
    floored: false,
    finalizedAt: EARLIER.toISOString(),
    finalizedTotal: 1_140_000,
    ...overrides,
  };
}

const PENALTY: LineKey = { component: 'penalty', contentId: LATE };
const TIKTOK_BONUS: LineKey = {
  component: 'performanceBonus',
  contentId: VIRAL,
  platform: 'tiktok',
};
const BY = { actorId: ADMIN, at: NOW };

function refusal(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return (error as ConflictException | NotFoundException).getResponse();
  }
  return expect.unreachable('the change must be refused');
}

describe('correctLine', () => {
  it('puts the new amount on the penalty line with the frozen system amount beside it (AC 2, 3)', () => {
    const change = correctLine(
      snapshot(),
      PENALTY,
      { amount: 10_000, reason: 'Telat karena sakit' },
      BY,
    );

    expect(change.oldAmount).toBe(30_000);
    expect(change.newAmount).toBe(10_000);
    expect(change.line).toEqual({
      ...penaltyLine(),
      amount: 10_000,
      correction: {
        systemAmount: 30_000,
        reason: 'Telat karena sakit',
        actorId: ADMIN,
        correctedAt: NOW.toISOString(),
      },
      corrections: [
        {
          action: 'corrected',
          oldAmount: 30_000,
          newAmount: 10_000,
          reason: 'Telat karena sakit',
          actorId: ADMIN,
          at: NOW.toISOString(),
        },
      ],
    });
    expect(change.snapshot.penalty.lines).toEqual([change.line]);
  });

  // Saving the amount a line already stands at changes nothing the invoice pays, so it must not
  // mark the line Diubah Admin nor move the version the creator acknowledges.
  it('refuses the amount the line already stands at, under Nominal', () => {
    expect(refusal(() => correctLine(snapshot(), PENALTY, { amount: 30_000, reason: 'Sama' }, BY))).toEqual({
      message: 'Data koreksi tidak valid',
      errors: { amount: 'Nominal sama dengan nominal sekarang' },
    });
  });

  it('sends a corrected line back to the system amount through Kembalikan, not a correction', () => {
    const { snapshot: corrected } = correctLine(snapshot(), PENALTY, { amount: 10_000, reason: 'Sakit' }, BY);

    expect(refusal(() => correctLine(corrected, PENALTY, { amount: 30_000, reason: 'Balik' }, BY))).toEqual({
      message: 'Data koreksi tidak valid',
      errors: { amount: 'Nominal ini hitungan sistem. Pakai Kembalikan ke Hitungan Sistem.' },
    });
  });

  it('moves the component and the totals by the difference; a lower penalty raises the total (AC 9)', () => {
    const { snapshot: corrected } = correctLine(
      snapshot(),
      PENALTY,
      { amount: 10_000, reason: 'Sakit' },
      BY,
    );

    expect(corrected.penalty.amount).toBe(10_000);
    expect(corrected.rawTotal).toBe(1_160_000);
    expect(corrected.total).toBe(1_160_000);
    expect(corrected.floored).toBe(false);
  });

  it('lowers the total when a bonus line goes down, touching only that platform (AC 1)', () => {
    const { snapshot: corrected, line } = correctLine(
      snapshot(),
      TIKTOK_BONUS,
      { amount: 20_000, reason: 'Views palsu' },
      BY,
    );

    expect(line.basis.platform).toBe('tiktok');
    expect(corrected.performanceBonus.lines[0]).toEqual(
      bonusLine('instagram', 100_000),
    );
    expect(corrected.performanceBonus.amount).toBe(120_000);
    expect(corrected.total).toBe(1_110_000);
  });

  it('removes a line with amount 0, as Hapus dari Penalti does (AC 2)', () => {
    const { snapshot: corrected, line } = correctLine(
      snapshot(),
      PENALTY,
      { amount: 0, reason: 'Hapus dari Penalti' },
      BY,
    );

    expect(line.amount).toBe(0);
    expect(line.correction?.systemAmount).toBe(30_000);
    expect(corrected.penalty.amount).toBe(0);
    expect(corrected.total).toBe(1_170_000);
  });

  // AC 5: the invoice stays Final and nothing else is recalculated or moved.
  it('leaves every other part of the snapshot as it was frozen', () => {
    const before = snapshot({ formula: null, performanceBonusPending: true });
    const { snapshot: corrected } = correctLine(
      before,
      PENALTY,
      { amount: 0, reason: 'Hapus' },
      BY,
    );

    expect(corrected.fixedRate).toBe(before.fixedRate);
    expect(corrected.additionalContent).toBe(before.additionalContent);
    expect(corrected.performanceBonus).toBe(before.performanceBonus);
    expect(corrected.adjustments).toBe(before.adjustments);
    expect(corrected.finalizedAt).toBe(before.finalizedAt);
    expect(corrected.finalizedTotal).toBe(1_140_000);
    expect(corrected.formula).toBeNull();
    expect(corrected.performanceBonusPending).toBe(true);
  });

  it('never changes the snapshot it was given', () => {
    const before = snapshot();
    const copy = structuredClone(before);

    correctLine(before, PENALTY, { amount: 0, reason: 'Hapus' }, BY);

    expect(before).toEqual(copy);
  });

  it('keeps the first system amount and adds to the history on a second correction', () => {
    const first = correctLine(
      snapshot(),
      PENALTY,
      { amount: 10_000, reason: 'Pertama' },
      { actorId: 'admin-0', at: EARLIER },
    );
    const second = correctLine(
      first.snapshot,
      PENALTY,
      { amount: 20_000, reason: 'Kedua' },
      BY,
    );

    expect(second.oldAmount).toBe(10_000);
    expect(second.line.correction).toEqual({
      systemAmount: 30_000,
      reason: 'Kedua',
      actorId: ADMIN,
      correctedAt: NOW.toISOString(),
    });
    expect(second.line.corrections?.map((entry) => entry.reason)).toEqual([
      'Pertama',
      'Kedua',
    ]);
    expect(second.snapshot.total).toBe(1_150_000);
  });

  it('holds the total at zero when a raised penalty outweighs the pay', () => {
    const { snapshot: corrected } = correctLine(
      snapshot(),
      PENALTY,
      { amount: 2_000_000, reason: 'Denda kontrak' },
      BY,
    );

    expect(corrected.rawTotal).toBe(-830_000);
    expect(corrected.total).toBe(0);
    expect(corrected.floored).toBe(true);
  });

  it('counts the adjustments in the totals without adding them twice', () => {
    const { snapshot: corrected } = correctLine(
      snapshot({
        adjustments: [],
        rawTotal: 1_120_000,
        total: 1_120_000,
      }),
      PENALTY,
      { amount: 0, reason: 'Hapus' },
      BY,
    );

    expect(corrected.total).toBe(1_150_000);
  });

  it('reads the component amount from its lines, so a pending bonus frozen at its measured lines still adds up', () => {
    const { snapshot: corrected } = correctLine(
      snapshot({
        performanceBonus: {
          amount: 100_000,
          status: 'calculated',
          lines: [
            bonusLine('instagram', 100_000),
            {
              ...bonusLine('tiktok', 0),
              basis: { platform: 'tiktok', metric: 'views', status: 'no_data' },
            },
          ],
        },
        rawTotal: 1_090_000,
        total: 1_090_000,
      }),
      TIKTOK_BONUS,
      { amount: 40_000, reason: 'Data dikirim manual' },
      BY,
    );

    expect(corrected.performanceBonus.amount).toBe(140_000);
    expect(corrected.total).toBe(1_130_000);
  });

  it('counts a component saved without an amount as zero before the correction', () => {
    const { snapshot: corrected } = correctLine(
      snapshot({
        penalty: { amount: null, status: 'calculated', lines: [penaltyLine()] },
        rawTotal: 1_170_000,
        total: 1_170_000,
      }),
      PENALTY,
      { amount: 10_000, reason: 'Sakit' },
      BY,
    );

    expect(corrected.penalty.amount).toBe(10_000);
    expect(corrected.total).toBe(1_160_000);
  });

  it.each([
    [
      'a content with no penalty line',
      { component: 'penalty', contentId: VIRAL },
    ],
    [
      'a platform the content has no bonus line on',
      { component: 'performanceBonus', contentId: LATE, platform: 'tiktok' },
    ],
    [
      'a bonus line without its platform',
      { component: 'performanceBonus', contentId: VIRAL },
    ],
    [
      'a penalty line named with a platform',
      { component: 'penalty', contentId: LATE, platform: 'tiktok' },
    ],
  ] as const)('answers 404 for %s', (_case, key) => {
    expect(() =>
      correctLine(snapshot(), key as LineKey, { amount: 0, reason: 'x' }, BY),
    ).toThrow(NotFoundException);
    expect(
      refusal(() =>
        correctLine(snapshot(), key as LineKey, { amount: 0, reason: 'x' }, BY),
      ),
    ).toEqual({
      code: 'INVOICE_LINE_NOT_FOUND',
      message: 'Baris invoice tidak ditemukan',
    });
  });
});

describe('revertLine', () => {
  it('returns a corrected line to its frozen system amount and keeps the history (AC 4)', () => {
    const corrected = correctLine(
      snapshot(),
      PENALTY,
      { amount: 0, reason: 'Hapus dari Penalti' },
      { actorId: 'admin-0', at: EARLIER },
    );

    const reverted = revertLine(corrected.snapshot, PENALTY, BY);

    expect(reverted.oldAmount).toBe(0);
    expect(reverted.newAmount).toBe(30_000);
    expect(reverted.line.amount).toBe(30_000);
    expect(reverted.line).not.toHaveProperty('correction');
    expect(reverted.line.corrections).toEqual([
      {
        action: 'corrected',
        oldAmount: 30_000,
        newAmount: 0,
        reason: 'Hapus dari Penalti',
        actorId: 'admin-0',
        at: EARLIER.toISOString(),
      },
      {
        action: 'reverted',
        oldAmount: 0,
        newAmount: 30_000,
        reason: null,
        actorId: ADMIN,
        at: NOW.toISOString(),
      },
    ]);
    expect(reverted.snapshot.penalty.amount).toBe(30_000);
    expect(reverted.snapshot.total).toBe(1_140_000);
  });

  it('starts the history on a corrected line saved without one', () => {
    const line = penaltyLine({
      amount: 0,
      correction: {
        systemAmount: 30_000,
        reason: 'Lama',
        actorId: 'admin-0',
        correctedAt: EARLIER.toISOString(),
      },
    });
    const before = snapshot({
      penalty: { amount: 0, status: 'calculated', lines: [line] },
      rawTotal: 1_170_000,
      total: 1_170_000,
    });

    const reverted = revertLine(before, PENALTY, BY);

    expect(reverted.line.corrections).toEqual([
      expect.objectContaining({ action: 'reverted', newAmount: 30_000 }),
    ]);
    expect(reverted.snapshot.total).toBe(1_140_000);
  });

  it('refuses a line no admin has corrected with a 409', () => {
    expect(() => revertLine(snapshot(), TIKTOK_BONUS, BY)).toThrow(
      ConflictException,
    );
    expect(refusal(() => revertLine(snapshot(), TIKTOK_BONUS, BY))).toEqual({
      code: 'INVOICE_LINE_NOT_CORRECTED',
      message: 'Nominal ini belum diubah Admin',
    });
  });

  it('answers 404 for a line the snapshot does not hold', () => {
    expect(
      refusal(() =>
        revertLine(snapshot(), { component: 'penalty', contentId: 'nope' }, BY),
      ),
    ).toEqual({
      code: 'INVOICE_LINE_NOT_FOUND',
      message: 'Baris invoice tidak ditemukan',
    });
  });
});

// PBI-32 AC 10, OWASP A01: the creator reads what changed and why, never which admin's id did it.
describe('componentForCreator', () => {
  it('drops the admin id from the correction and from every history entry, naming each field kept', () => {
    const { snapshot: corrected } = correctLine(
      snapshot(),
      PENALTY,
      { amount: 0, reason: 'Hapus dari Penalti' },
      BY,
    );
    const { snapshot: reverted } = revertLine(corrected, PENALTY, BY);
    const { snapshot: again } = correctLine(
      reverted,
      PENALTY,
      { amount: 5_000, reason: 'Satu hari saja' },
      BY,
    );

    const [line] = componentForCreator(again.penalty).lines;

    expect(line).toEqual({
      ...penaltyLine(),
      amount: 5_000,
      correction: {
        systemAmount: 30_000,
        reason: 'Satu hari saja',
        correctedAt: NOW.toISOString(),
      },
      corrections: [
        expect.objectContaining({ action: 'corrected', newAmount: 0 }),
        expect.objectContaining({ action: 'reverted', reason: null }),
        expect.objectContaining({ action: 'corrected', newAmount: 5_000 }),
      ],
    });
    expect(JSON.stringify(line)).not.toContain(ADMIN);
  });

  it('keeps a line nobody corrected and the component around it as they are', () => {
    const bonus = snapshot().performanceBonus;

    expect(componentForCreator(bonus)).toEqual(bonus);
  });
});

// PBI-32 AC 8: Aktivitas names who corrected a line, for the admin and the creator,
// read live as an adjustment's actorName is, so a snapshot never freezes a name.
describe('naming who corrected a line', () => {
  const OTHER = 'admin-2';

  /** The penalty corrected by ADMIN, then reverted and corrected again by OTHER; the bonus untouched. */
  function correctedTwice(): InvoiceSnapshotDto {
    const first = correctLine(
      snapshot(),
      PENALTY,
      { amount: 0, reason: 'Hapus dari Penalti' },
      BY,
    );
    const reverted = revertLine(first.snapshot, PENALTY, {
      actorId: OTHER,
      at: NOW,
    });
    return correctLine(
      reverted.snapshot,
      PENALTY,
      { amount: 5_000, reason: 'Satu hari saja' },
      { actorId: OTHER, at: NOW },
    ).snapshot;
  }

  it('lists every admin id behind a correction or a history entry once', () => {
    const both = correctLine(
      correctedTwice(),
      TIKTOK_BONUS,
      { amount: 0, reason: 'Hapus dari Bonus' },
      BY,
    ).snapshot;

    expect([...correctionActorIds(both)].sort()).toEqual([ADMIN, OTHER]);
  });

  it('lists no id on a snapshot nobody corrected', () => {
    expect(correctionActorIds(snapshot())).toEqual([]);
  });

  it('names the correction and each history entry by the account behind its id', () => {
    const names = new Map([
      [ADMIN, 'Rani'],
      [OTHER, 'Sinta Dewi'],
    ]);

    const named = withCorrectionNames(correctedTwice(), names);

    const [line] = named.penalty.lines;
    expect(line.correction).toMatchObject({
      actorId: OTHER,
      actorName: 'Sinta Dewi',
    });
    expect(line.corrections?.map((entry) => entry.actorName)).toEqual([
      'Rani',
      'Sinta Dewi',
      'Sinta Dewi',
    ]);
  });

  it('names an id no account answers for as Admin, never as blank', () => {
    const named = withCorrectionNames(correctedTwice(), new Map());

    expect(named.penalty.lines[0].correction?.actorName).toBe('Admin');
    expect(
      named.penalty.lines[0].corrections?.every(
        (entry) => entry.actorName === 'Admin',
      ),
    ).toBe(true);
  });

  it('leaves lines nobody corrected, and the rest of the snapshot, as they are', () => {
    const before = correctedTwice();

    const named = withCorrectionNames(before, new Map([[OTHER, 'Sinta']]));

    expect(named.performanceBonus).toBe(before.performanceBonus);
    expect(named.fixedRate).toBe(before.fixedRate);
    expect(named.total).toBe(before.total);
    expect(before.penalty.lines[0].correction).not.toHaveProperty('actorName');
  });

  it('names a reverted line by its history only, and keeps its untouched neighbour the same', () => {
    const corrected = correctLine(
      snapshot(),
      TIKTOK_BONUS,
      { amount: 0, reason: 'Hapus dari Bonus' },
      BY,
    ).snapshot;
    const reverted = revertLine(corrected, TIKTOK_BONUS, BY).snapshot;

    const named = withCorrectionNames(reverted, new Map([[ADMIN, 'Rani']]));

    const [instagram, tiktok] = named.performanceBonus.lines;
    expect(instagram).toBe(reverted.performanceBonus.lines[0]);
    expect(tiktok).not.toHaveProperty('correction');
    expect(tiktok.corrections?.map((entry) => entry.actorName)).toEqual([
      'Rani',
      'Rani',
    ]);
  });

  // The creator reads who by name (AC 8), still never the admin's id (OWASP A01).
  it('keeps the name, not the id, in what the creator reads', () => {
    const named = withCorrectionNames(
      correctedTwice(),
      new Map([
        [ADMIN, 'Rani'],
        [OTHER, 'Sinta Dewi'],
      ]),
    );

    const [line] = componentForCreator(named.penalty).lines;

    expect(line.correction).toEqual({
      systemAmount: 30_000,
      reason: 'Satu hari saja',
      actorName: 'Sinta Dewi',
      correctedAt: NOW.toISOString(),
    });
    expect(line.corrections?.map((entry) => entry.actorName)).toEqual([
      'Rani',
      'Sinta Dewi',
      'Sinta Dewi',
    ]);
    expect(JSON.stringify(line)).not.toContain(ADMIN);
    expect(JSON.stringify(line)).not.toContain(OTHER);
  });
});

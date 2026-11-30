import { Prisma } from '@prisma/client';
import {
  ADJUSTMENT_CHANGES,
  adjustmentChangeDto,
  forCreator,
  type AdjustmentChangeRow,
} from './adjustment-change.js';

const EDITED: AdjustmentChangeRow = {
  id: 'change-1',
  action: 'updated',
  old_amount: new Prisma.Decimal('200000'),
  new_amount: new Prisma.Decimal('-150000.50'),
  reason: 'Salah input',
  old_reason: 'Bonus event',
  adjustment_id: 'adj-1',
  adjustment_created_at: new Date('2026-11-01T02:00:00.000Z'),
  created_at: new Date('2026-11-30T03:00:00.000Z'),
  users: { email: 'rina@example.com', name: 'Rina Wijaya' },
};

// PBI-32 (32.2, AC 8): each edit and delete of an adjustment as the invoice's "Aktivitas" tells it.
describe('adjustmentChangeDto', () => {
  it('answers an edit with both amounts as numbers, the reason, who and when', () => {
    expect(adjustmentChangeDto(EDITED)).toEqual({
      id: 'change-1',
      action: 'updated',
      oldAmount: 200_000,
      newAmount: -150_000.5,
      reason: 'Salah input',
      actorName: 'Rina Wijaya',
      createdAt: '2026-11-30T03:00:00.000Z',
      adjustmentId: 'adj-1',
      oldReason: 'Bonus event',
      adjustmentCreatedAt: '2026-11-01T02:00:00.000Z',
    });
  });

  it('answers a delete with no amount left behind', () => {
    expect(
      adjustmentChangeDto({ ...EDITED, action: 'deleted', new_amount: null }),
    ).toMatchObject({ action: 'deleted', oldAmount: 200_000, newAmount: null });
  });

  it('names the admin by email while the account has no name', () => {
    expect(
      adjustmentChangeDto({
        ...EDITED,
        users: { email: 'rina@example.com', name: null },
      }).actorName,
    ).toBe('rina@example.com');
  });

  it('answers null for what a change recorded before they were kept does not know', () => {
    expect(
      adjustmentChangeDto({
        ...EDITED,
        old_reason: null,
        adjustment_created_at: null,
      }),
    ).toMatchObject({ oldReason: null, adjustmentCreatedAt: null });
  });

  // OWASP A08: a value the table's check never lets in is not passed on as an action.
  it('refuses an action other than updated or deleted', () => {
    expect(() => adjustmentChangeDto({ ...EDITED, action: 'created' })).toThrow(
      'Unknown adjustment change action',
    );
  });

  it('reads oldest first, with the account name and email only', () => {
    expect(ADJUSTMENT_CHANGES).toEqual({
      select: {
        id: true,
        action: true,
        old_amount: true,
        new_amount: true,
        reason: true,
        old_reason: true,
        adjustment_id: true,
        adjustment_created_at: true,
        created_at: true,
        users: { select: { email: true, name: true } },
      },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
  });
});

describe('forCreator', () => {
  // OWASP A01: the creator reads what changed, why and when, never which admin did it.
  it('leaves the admin out', () => {
    expect(forCreator(adjustmentChangeDto(EDITED))).toEqual({
      id: 'change-1',
      action: 'updated',
      oldAmount: 200_000,
      newAmount: -150_000.5,
      reason: 'Salah input',
      actorName: null,
      createdAt: '2026-11-30T03:00:00.000Z',
      adjustmentId: 'adj-1',
      oldReason: 'Bonus event',
      adjustmentCreatedAt: '2026-11-01T02:00:00.000Z',
    });
  });
});

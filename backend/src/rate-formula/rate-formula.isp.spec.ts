import { UnprocessableEntityException } from '@nestjs/common';
import { checkRateFormula, MAX_TIER_AMOUNT } from './rate-formula.js';

// Input Space Partitioning of one platform's tiers (Ammann & Offutt, ch. 6), Base Choice Coverage.
// The input domain model and the map from each required test to a test are in
// docs/test-design-optimization.md, section 3. rate-formula.spec.ts already holds 10 of the 18
// required tests; these are the 8 it lacked. Each changes ONE characteristic from the base, so
// the tier beside the faulty one stays valid: rate-formula.spec.ts sends a faulty tier alone,
// which changes the number of tiers too, and with one tier "every" and "some" read the same.
//
// Base: a list of 2 whole tiers, all above 0 and below 999.999.999, sent in ascending order, with
// distinct minimums and a rising bonus.

const LOWER = { threshold: 10000, bonus: 150000 };
const HIGHER = { threshold: 40000, bonus: 400000 };

const TIKTOK = { metric: 'likes', tiers: [{ threshold: 5000, bonus: 100000 }] };

function body(tiers: unknown) {
  return {
    specificBonus: 100000,
    latePenaltyPerDay: 50000,
    maxPenaltyDays: 3,
    performanceBonus: { instagram: { metric: 'views', tiers }, tiktok: TIKTOK },
  };
}

/** The error recorded for Instagram's tiers, and that it is the only one. */
function tiersErrorOf(tiers: unknown): string | undefined {
  try {
    checkRateFormula(body(tiers));
  } catch (error) {
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    const { errors } = (
      error as UnprocessableEntityException
    ).getResponse() as {
      errors: Record<string, string>;
    };
    expect(Object.keys(errors)).toEqual(['performanceBonus.instagram.tiers']);
    return errors['performanceBonus.instagram.tiers'];
  }
  return undefined;
}

describe('checkRateFormula, tiers by Base Choice (ISP)', () => {
  describe('C, whole tiers: one faulty tier beside a valid one', () => {
    it.each([
      ['C2, a tier that is not an object', [LOWER, null]],
      [
        'C3, a fractional minimum',
        [LOWER, { threshold: 40000.5, bonus: 400000 }],
      ],
      [
        'C4, a bonus in a string',
        [LOWER, { threshold: 40000, bonus: '400000' }],
      ],
    ])('%s', (_, tiers) => {
      expect(tiersErrorOf(tiers)).toBe('Minimum dan bonus harus angka bulat.');
    });
  });

  describe('D, above 0: one tier at 0 beside a valid one', () => {
    it.each([
      ['D2, a zero minimum', [{ threshold: 0, bonus: 150000 }, HIGHER]],
      ['D3, a zero bonus', [LOWER, { threshold: 40000, bonus: 0 }]],
    ])('%s', (_, tiers) => {
      expect(tiersErrorOf(tiers)).toBe('Minimum dan bonus harus lebih dari 0.');
    });
  });

  describe('E, at most 999.999.999: one tier past it beside a valid one', () => {
    it.each([
      [
        'E3, a minimum past it',
        [LOWER, { threshold: MAX_TIER_AMOUNT + 1, bonus: 400000 }],
      ],
      [
        'E4, a bonus past it',
        [LOWER, { threshold: 40000, bonus: MAX_TIER_AMOUNT + 1 }],
      ],
    ])('%s', (_, tiers) => {
      expect(tiersErrorOf(tiers)).toBe('Angka terlalu besar.');
    });
  });

  it('F2, two valid tiers sent highest first are saved lowest first', () => {
    expect(tiersErrorOf([HIGHER, LOWER])).toBeUndefined();
    expect(
      checkRateFormula(body([HIGHER, LOWER])).performanceBonus.instagram.tiers,
    ).toEqual([LOWER, HIGHER]);
  });
});

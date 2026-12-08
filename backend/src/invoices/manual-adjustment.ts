import { MAX_FIXED_RATE } from '../creators/new-creator.js';
import { AmountReasonBody } from './amount-reason-body.js';

/** One adjustment moves an invoice by at most a whole contract's fixed-rate cap, either way. */
export const MAX_ADJUSTMENT = MAX_FIXED_RATE;

export interface ManualAdjustmentInput {
  amount: number;
  reason: string;
}

/** An adjustment's amount: whole rupiah, either way, never zero. */
class ManualAdjustmentBody extends AmountReasonBody {
  protected readonly refusal = 'Data penyesuaian tidak valid';

  protected amountError(amount: unknown): string | undefined {
    if (
      // Stryker disable next-line ConditionalExpression: equivalent mutant. Number.isInteger already answers false for anything that is not a number; the typeof check is there to narrow the type for Math.abs below.
      typeof amount !== 'number' ||
      !Number.isInteger(amount) ||
      amount === 0
    ) {
      return 'Nominal harus angka bulat dan bukan nol';
    }
    if (Math.abs(amount) > MAX_ADJUSTMENT) {
      // Checked before anything stores it: past 2^53 a number has already been rounded on parse.
      return 'Nominal maksimal Rp10.000.000 per penyesuaian';
    }
    return undefined;
  }
}

const MANUAL_ADJUSTMENT_BODY = new ManualAdjustmentBody();

/** Strict boundary validation keeps actor and lifecycle fields server controlled. */
export function checkManualAdjustment(body: unknown): ManualAdjustmentInput {
  return MANUAL_ADJUSTMENT_BODY.check(body);
}

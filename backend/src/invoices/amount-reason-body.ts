import { UnprocessableEntityException } from '@nestjs/common';

/** What an admin's invoice money body holds once checked: whole rupiah and a trimmed reason. */
export interface AmountAndReason {
  amount: number;
  reason: string;
}

/**
 * Template Method: the one order in which an admin's invoice money body (a manual adjustment,
 * a line correction) is checked. `check` fixes the steps: an object, no field the server owns,
 * the amount, the reason, then every error at once. A subclass supplies only the step that
 * differs (what a valid amount is) and the wording of its refusal. It never reorders the steps
 * or skips one, so a rule added to a shared step holds for every body at once.
 */
export abstract class AmountReasonBody {
  /** The refusal's message; also the one error a body that is not an object gets. */
  protected abstract readonly refusal: string;

  /** The step that differs: what is wrong with the amount, or undefined when nothing is. */
  protected abstract amountError(amount: unknown): string | undefined;

  /** The template method. Strict boundary validation keeps actor and lifecycle fields server controlled. */
  check(body: unknown): AmountAndReason {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw this.invalid({ body: this.refusal });
    }

    const errors: Record<string, string> = {};
    const input = body as Record<string, unknown>;
    for (const key of Object.keys(input)) {
      if (key !== 'amount' && key !== 'reason') {
        errors[key] = 'Field ini tidak dapat dikirim';
      }
    }

    const amountError = this.amountError(input.amount);
    if (amountError !== undefined) {
      errors.amount = amountError;
    }

    const reason = input.reason;
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      errors.reason = 'Alasan wajib diisi';
    } else if (Array.from(reason.trim()).length > 500) {
      errors.reason = 'Alasan maksimal 500 karakter';
    }

    if (Object.keys(errors).length > 0) throw this.invalid(errors);

    return {
      amount: input.amount as number,
      reason: (reason as string).trim(),
    };
  }

  /** A 422 in this body's words, for the checks a caller makes after `check` as well. */
  invalid(errors: Record<string, string>): UnprocessableEntityException {
    return new UnprocessableEntityException({
      message: this.refusal,
      errors,
    });
  }
}

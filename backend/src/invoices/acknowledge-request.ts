import { UnprocessableEntityException } from '@nestjs/common';

/** The largest version invoices.version (integer) holds. */
const MAX_VERSION = 2_147_483_647;

export interface AcknowledgeRequest {
  /** The version of the invoice the creator read before accepting it (PBI-32 AC 11). */
  version: number;
}

/**
 * Strict boundary validation. The version is required: an acknowledgement that left it out would
 * accept whatever the invoice says by then, which is the check this exists for.
 */
export function checkAcknowledgeRequest(body: unknown): AcknowledgeRequest {
  // No body at all is read as an empty one, so it is told the version is missing.
  const input = body === undefined ? {} : body;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid({ body: 'Data konfirmasi tidak valid' });
  }

  const fields = input as Record<string, unknown>;
  const errors: Record<string, string> = {};
  for (const key of Object.keys(fields)) {
    if (key !== 'version') errors[key] = 'Field ini tidak dapat dikirim';
  }

  const { version } = fields;
  if (version === undefined) {
    errors.version = 'Versi invoice wajib dikirim';
  } else if (
    !Number.isInteger(version) ||
    (version as number) < 0 ||
    (version as number) > MAX_VERSION
  ) {
    errors.version = 'Versi invoice harus bilangan bulat 0 atau lebih';
  }

  if (Object.keys(errors).length > 0) throw invalid(errors);

  return { version: version as number };
}

function invalid(errors: Record<string, string>): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: 'Data konfirmasi tidak valid',
    errors,
  });
}

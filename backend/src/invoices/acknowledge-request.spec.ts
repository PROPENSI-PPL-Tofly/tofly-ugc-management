import { UnprocessableEntityException } from '@nestjs/common';
import { checkAcknowledgeRequest } from './acknowledge-request.js';

/** The per-field errors of the 422 the validator throws for `body`. */
function errorsFor(body: unknown): Record<string, string> {
  try {
    checkAcknowledgeRequest(body);
  } catch (error) {
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    const response = (error as UnprocessableEntityException).getResponse();
    expect(response).toMatchObject({ message: 'Data konfirmasi tidak valid' });
    return (response as { errors: Record<string, string> }).errors;
  }
  return expect.unreachable('the request must be rejected');
}

// PBI-32 (32.2, AC 11): the creator names the version of the invoice they read, so an amount the
// Admin changed after that is never acknowledged unseen.
describe('checkAcknowledgeRequest', () => {
  it.each([0, 1, 41, 2_147_483_647])('takes version %i as sent', (version) => {
    expect(checkAcknowledgeRequest({ version })).toEqual({ version });
  });

  // OWASP Top 10:2025 A06 (Insecure Design): leaving the version out must not skip the check.
  it.each([
    ['no body', undefined],
    ['an empty body', {}],
  ])('refuses %s: the version is required', (_case, body) => {
    expect(errorsFor(body)).toEqual({ version: 'Versi invoice wajib dikirim' });
  });

  // OWASP Top 10:2025 A05 (Injection): only a whole number the column can hold.
  it.each([
    -1,
    1.5,
    '3',
    null,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2_147_483_648,
    {},
  ])('refuses %j as the version', (version) => {
    expect(errorsFor({ version })).toEqual({
      version: 'Versi invoice harus bilangan bulat 0 atau lebih',
    });
  });

  it.each([null, [], 'version=1', 3])('refuses %j as the body', (body) => {
    expect(errorsFor(body)).toEqual({ body: 'Data konfirmasi tidak valid' });
  });

  // OWASP Top 10:2025 A08 (Software and Data Integrity Failures): who and when come from the server.
  it('refuses any other field', () => {
    expect(
      errorsFor({ version: 2, acknowledged_by: 'someone', status: 'paid' }),
    ).toEqual({
      acknowledged_by: 'Field ini tidak dapat dikirim',
      status: 'Field ini tidak dapat dikirim',
    });
  });
});

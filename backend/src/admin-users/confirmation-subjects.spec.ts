import { hashLoginCode } from '../auth/email/login-code-hash.js';
import { checkEmail } from '../creators/new-creator.js';
import { confirmSubject, emailChangeSubject } from './confirmation-subjects.js';

// SCRUM-330: every emailed code shares one HMAC secret, so the subject alone keeps a code for one
// purpose from passing for another (OWASP A04:2025 Cryptographic Failures). These run the real
// HMAC: a stand-in would prove nothing about which inputs it can tell apart.

const SECRET = 'a-test-secret-of-at-least-thirty-two-characters';
const CODE = '482193';
const ACTOR = '0b5e3a52-8f4c-4b8e-9a37-2f0c1d6e7a11';
const TARGET = '7c1d9e44-3a2b-4f6e-8d10-5b9a8c7e6f22';
const OTHER = '9e8d7c6b-5a49-4382-a716-1f0e2d3c4b33';
const NEW_EMAIL = 'bimo.baru@tofly.id';

const hashOf = (subject: string) => hashLoginCode(subject, CODE, SECRET);

describe('emailChangeSubject', () => {
  it('binds the same six digits to one actor, one target and one new address', () => {
    const bound = hashOf(emailChangeSubject(ACTOR, TARGET, NEW_EMAIL));

    expect(hashOf(emailChangeSubject(ACTOR, TARGET, NEW_EMAIL))).toBe(bound);
    expect(hashOf(emailChangeSubject(OTHER, TARGET, NEW_EMAIL))).not.toBe(
      bound,
    );
    expect(hashOf(emailChangeSubject(ACTOR, OTHER, NEW_EMAIL))).not.toBe(bound);
    expect(
      hashOf(emailChangeSubject(ACTOR, TARGET, 'bimo.lain@tofly.id')),
    ).not.toBe(bound);
  });

  it('keeps an email-change code apart from a confirmation code and a sign-in code', () => {
    const emailChange = hashOf(emailChangeSubject(ACTOR, TARGET, NEW_EMAIL));

    expect(emailChange).not.toBe(hashOf(confirmSubject(ACTOR)));
    expect(emailChange).not.toBe(hashOf(NEW_EMAIL));
  });

  it.each([
    ['a confirmation', confirmSubject(ACTOR)],
    ['an email change', emailChangeSubject(ACTOR, TARGET, NEW_EMAIL)],
  ])(
    'never yields a subject that passes as a sign-in address (%s)',
    (_, subject) => {
      // A sign-in code is hashed under its bare address, which can never hold a colon; a purpose
      // subject always does, so no address can ever share a hash input with it.
      const errors: { email?: string } = {};

      checkEmail(subject, errors);

      expect(errors.email).toBe('Format email tidak valid');
    },
  );
});

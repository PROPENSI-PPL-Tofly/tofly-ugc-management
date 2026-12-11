import { Prisma } from '@prisma/client';
import { isUniqueViolation } from './unique-violation.js';

// One place that knows what Prisma's "unique constraint failed" looks like, for every write
// that turns a collision into its own answer (an email taken, a link already stored).

function known(code: string, meta?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError('Request failed', {
    code,
    clientVersion: 'test',
    meta,
  });
}

describe('isUniqueViolation', () => {
  it("is true for Prisma's unique constraint error (P2002)", () => {
    expect(isUniqueViolation(known('P2002'))).toBe(true);
  });

  it.each([
    ['a foreign key failure', 'P2003'],
    ['a write conflict', 'P2034'],
    ['a missing record', 'P2025'],
  ])('is false for another Prisma error: %s', (_label, code) => {
    expect(isUniqueViolation(known(code))).toBe(false);
  });

  it.each([
    [
      'an Error that only carries the code',
      Object.assign(new Error('x'), { code: 'P2002' }),
    ],
    [
      'a plain object shaped like one',
      { code: 'P2002', name: 'PrismaClientKnownRequestError' },
    ],
    ['the code as text', 'P2002'],
    ['nothing', undefined],
    ['null', null],
  ])(
    'is false for anything that is not a Prisma error: %s',
    (_label, value) => {
      expect(isUniqueViolation(value)).toBe(false);
    },
  );

  // A caller that needs to know which constraint failed reads meta.target with no cast.
  it('narrows the error so its meta can be read', () => {
    const error: unknown = known('P2002', { target: ['normalized_url'] });

    expect(isUniqueViolation(error) && error.meta?.target).toEqual([
      'normalized_url',
    ]);
  });
});

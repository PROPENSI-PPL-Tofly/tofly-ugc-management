import { Prisma } from '@prisma/client';

// One place that knows what Prisma's "unique constraint failed" looks like, for every write that
// turns a collision into its own answer: an email already taken, a link already stored, a race
// another request won between this one's check and its insert.

/** Whether a write failed on a unique constraint (Prisma's P2002), and nothing else. */
export function isUniqueViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

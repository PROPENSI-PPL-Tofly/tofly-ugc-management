// The row locks every change to who has Super Admin access takes (PBI-23), and the email change
// takes too (SCRUM-330): one order for every caller, so two of them wait for each other instead of
// deadlocking.

import { forbidden } from '../auth/admin.guard.js';

/** The part of a transaction the locks need. */
export interface LockingTransaction {
  $queryRaw(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown>;
}

/**
 * Locks every active Super Admin and the target, in id order, before anything is read, so two
 * Super Admins demoting or deactivating each other wait for one another instead of both seeing
 * a second Super Admin, and cannot deadlock. Answers the active Super Admins as the lock found
 * them.
 */
export async function lockSuperAdmins(
  tx: LockingTransaction,
  id: string,
): Promise<string[]> {
  const rows = (await tx.$queryRaw`
    select id, (admin_role = 'super_admin' and is_active) as active_super
    from users
    where (admin_role = 'super_admin' and is_active) or id = ${id}::uuid
    order by id for update`) as { id: string; active_super: boolean }[];
  return rows.filter((row) => row.active_super).map((row) => row.id);
}

/**
 * SuperAdminGuard read the actor's role when the request came in. Another Super Admin may have
 * demoted or deactivated them while this request waited for the lock, so the rows the lock found
 * decide (OWASP A01:2025).
 */
export function refuseUnlessStillSuperAdmin(
  actorId: string,
  supers: string[],
): void {
  if (!supers.includes(actorId)) {
    throw forbidden('Halaman ini hanya untuk Super Admin');
  }
}

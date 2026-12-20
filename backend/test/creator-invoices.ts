// What the creator reads on Pembayaran, for e2e specs that act as the creator (PBI-32 AC 11).
import type { as } from './sessions.js';

/**
 * The invoice version the creator reads in GET /me/invoices, which their acknowledgement names.
 * Not theirs, or no such contract: nothing to read, so the version they could name is 0.
 */
export async function readVersion(
  client: ReturnType<typeof as>,
  contractId: string,
): Promise<number> {
  const { body } = await client.get('/me/invoices').expect(200);
  const items = body.items as { contract: { id: string }; version: number }[];
  return items.find((item) => item.contract.id === contractId)?.version ?? 0;
}

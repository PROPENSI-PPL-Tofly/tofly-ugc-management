import { checkAuditLogQuery } from './audit-log-query.js';

// Edge-Pair Coverage of checkAuditLogQuery's control flow graph (Ammann & Offutt, ch. 7); the
// graph and the pairs are in docs/test-design-optimization.md, section 4. The existing tests took
// every branch (100% branch coverage) and 35 of the 37 feasible edge pairs. Both pairs they
// missed need an action filter without a category or a creator filter: every test that sent an
// action also sent both of those.

describe('checkAuditLogQuery, edge pairs branch coverage left out', () => {
  it('reads an action filter alone: n12 → n14 → n15 and n15 → n16 → n18', () => {
    expect(
      checkAuditLogQuery(1, { action: 'invoice_finalized' }).filter.toWhere(),
    ).toEqual({ AND: [{ action: { in: ['invoice_finalized'] } }] });
  });
});

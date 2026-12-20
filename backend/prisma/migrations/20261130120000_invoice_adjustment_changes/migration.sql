-- PBI-32 (32.2): an Admin edits or deletes an adjustment until the creator acknowledges, and the
-- creator never acknowledges a total that moved after they opened it.

-- Every change to what an invoice pays moves its version by one; the acknowledgement names the
-- version the creator saw and is refused when it is no longer the current one.
alter table invoices
  add column version integer not null default 0 check (version >= 0);

-- Every edit and delete of an adjustment, for the invoice's "Aktivitas" (AC 8). The adjustment
-- row itself goes on delete, so adjustment_id keeps which one it was without a foreign key.
create table invoice_adjustment_changes (
  id            uuid primary key default gen_random_uuid(),
  invoice_id    uuid not null
    references invoices(id) on delete cascade on update no action,
  adjustment_id uuid not null,
  action        text not null check (action in ('updated', 'deleted')),
  -- Unconstrained numeric, as invoice_adjustments.amount: an adjustment is never zero.
  old_amount    numeric not null check (old_amount <> 0),
  new_amount    numeric check (new_amount <> 0),
  reason        varchar(500) not null check (length(btrim(reason)) > 0),
  actor_user_id uuid not null
    references users(id) on delete restrict on update no action,
  created_at    timestamptz(6) not null default now(),
  -- An edit leaves an amount behind and a delete leaves none.
  check ((action = 'deleted') = (new_amount is null))
);

create index invoice_adjustment_changes_invoice_created_idx
  on invoice_adjustment_changes (invoice_id, created_at, id);

create index invoice_adjustment_changes_actor_user_idx
  on invoice_adjustment_changes (actor_user_id);

-- The backend alone reads or writes it, as the invoice's other tables.
alter table invoice_adjustment_changes enable row level security;
revoke all on table invoice_adjustment_changes from anon, authenticated;

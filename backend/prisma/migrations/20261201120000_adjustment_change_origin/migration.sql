-- PBI-32 (AC 8): Aktivitas tells when an adjustment was added, with the amount and reason it was
-- added with, after it is edited or deleted. The adjustment row is overwritten on edit and gone
-- after a delete, so each change keeps the reason it replaced and when the adjustment was made.
-- Null on changes recorded before this migration.
alter table invoice_adjustment_changes
  add column old_reason            varchar(500) check (length(btrim(old_reason)) > 0),
  add column adjustment_created_at timestamptz(6);

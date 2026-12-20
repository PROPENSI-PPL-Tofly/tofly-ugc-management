-- The 08:00 email run (PBI-11) reads only the emails not yet sent: failed or pending ones to
-- retry, and ones left sending to close. Every sent email stays in this table, so without an
-- index both queries read every row (EXPLAIN ANALYZE on 200,000 rows: sequential scans of
-- 11.8 ms and 19.8 ms). By status, then the last change, each reads only the rows it needs.
create index email_log_status_updated_idx on email_log (status, updated_at);

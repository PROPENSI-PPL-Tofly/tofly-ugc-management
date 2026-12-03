-- Synthetic "Log Aktivitas" data for the k6 load test (docs/perf/audit-logs-load-testing.md).
--
-- DISPOSABLE DATABASES ONLY. audit_logs is append-only (its trigger refuses UPDATE, DELETE and
-- TRUNCATE), so rows written here can never be cleaned up: the database is meant to be thrown away
-- after the run. The guard below refuses to run unless
--   * the database is named exactly `tofly_perf`,
--   * audit_logs is still empty (a second seed would double the rows and break the expected totals),
--   * no user exists outside the synthetic @perf.tofly.invalid domain (a real or demo database has).
--
-- Deterministic: no random(), no now(). The same `rows` and `creators` give the same rows, ids and
-- timestamps on every run, so a baseline and a comparison run read identical data.
--
--   psql "$MIGRATOR_DB_URL" -X -q -v ON_ERROR_STOP=1 -v rows=100000 -v creators=2000 \
--     -f performance/seed-audit-logs.sql
--
-- What k6 relies on (backend/performance/audit-logs.k6.js keeps the same constants):
--   * actions cycle by row number through 20 of the 21 actions of src/audit/audit-actions.ts
--     (buffer_changed is left out, see the actions list), so each seeded action has rows/20
--     entries when rows is a multiple of 20;
--   * 40 Admin actors "Perf Admin 01".."Perf Admin 40" (01-03 are Super Admins); actor 01 acted as
--     "Perf Admin 01 Lama" in the older half, so the filter options must name them by the newer name;
--   * creators 0001..0010 also act as creators on their own creator / invoice entries;
--   * 1 in 10 entries is "Sistem" (no actor_user_id);
--   * creator entries point at `creators` creators, and 1 in 97 at a creator that does not exist,
--     which the API must show as no creator and leave out of the filter options;
--   * timestamps spread evenly over 2025-01-01 .. 2026-11-30 (UTC) in groups of four identical
--     moments, so the id tie-break of the newest-first order is exercised on every page.

\if :{?rows}
\else
  \set rows 100000
\endif
\if :{?creators}
\else
  \set creators 2000
\endif

select set_config('tofly_perf.rows', :'rows', false) as rows_set,
       set_config('tofly_perf.creators', :'creators', false) as creators_set \gset

do $$
begin
  if current_database() <> 'tofly_perf' then
    raise exception 'refusing to seed %: the load-test seed only runs on a database named tofly_perf',
      current_database();
  end if;
  if exists (select 1 from audit_logs) then
    raise exception 'refusing to seed: audit_logs already has rows (append-only, so use a fresh database)';
  end if;
  if exists (select 1 from users where email not like '%@perf.tofly.invalid') then
    raise exception 'refusing to seed: this database has users outside @perf.tofly.invalid';
  end if;
  if current_setting('tofly_perf.rows')::int not between 20 and 5000000
     or current_setting('tofly_perf.creators')::int not between 10 and 100000 then
    raise exception 'rows must be 20..5000000 and creators 10..100000';
  end if;
end
$$;

begin;

-- The creators the entries are about: a user each (creators.user_id is required), no admin.
insert into users (id, email, is_admin)
select md5('tofly-perf-creator-user-' || c)::uuid,
       'perf-creator-' || lpad(c::text, 4, '0') || '@perf.tofly.invalid',
       false
from generate_series(1, current_setting('tofly_perf.creators')::int) as c;

insert into creators (id, user_id, first_name, last_name)
select md5('tofly-perf-creator-' || c)::uuid,
       md5('tofly-perf-creator-user-' || c)::uuid,
       'Perf',
       'Creator ' || lpad(c::text, 4, '0')
from generate_series(1, current_setting('tofly_perf.creators')::int) as c;

-- src/audit/audit-actions.ts, in its order: action, category, target type.
with actions (idx, action, category, target_type) as (
  values
    (0, 'admin_added', 'akses_admin', 'admin'),
    (1, 'admin_changed', 'akses_admin', 'admin'),
    (2, 'admin_deactivated', 'akses_admin', 'admin'),
    (3, 'admin_reactivated', 'akses_admin', 'admin'),
    (4, 'creator_added', 'creator_kontrak', 'creator'),
    (5, 'creator_changed', 'creator_kontrak', 'creator'),
    (6, 'contract_extended', 'creator_kontrak', 'contract'),
    (7, 'period_changed', 'creator_kontrak', 'contract'),
    (8, 'period_deleted', 'creator_kontrak', 'contract'),
    (9, 'contract_ended_early', 'creator_kontrak', 'contract'),
    (10, 'manual_performance_saved', 'creator_kontrak', 'content_link'),
    (11, 'invoice_finalized', 'invoice_pembayaran', 'invoice'),
    (12, 'invoice_line_corrected', 'invoice_pembayaran', 'invoice'),
    (13, 'invoice_adjustment_updated', 'invoice_pembayaran', 'invoice'),
    (14, 'invoice_adjustment_deleted', 'invoice_pembayaran', 'invoice'),
    (15, 'invoice_acknowledged', 'invoice_pembayaran', 'invoice'),
    (16, 'payment_proof_uploaded', 'invoice_pembayaran', 'invoice'),
    (17, 'payment_confirmed', 'invoice_pembayaran', 'invoice'),
    (18, 'invoice_cancelled', 'invoice_pembayaran', 'invoice'),
    (19, 'rate_formula_changed', 'pengaturan', 'rate_formula')
    -- buffer_changed (pengaturan) is left out so the cycle stays 20 long; pengaturan still has rows.
),
params as (
  select current_setting('tofly_perf.rows')::int as n,
         current_setting('tofly_perf.creators')::int as creators,
         timestamptz '2025-01-01 00:00:00+00' as first_at,
         extract(epoch from timestamptz '2026-11-30 23:59:59+00'
                          - timestamptz '2025-01-01 00:00:00+00') as span
),
numbered as (
  select i,
         (i - 1) % 20 as action_idx,
         ((i - 1) / 20) % 50 as slot,
         ((i - 1) / 20) as cycle,
         p.*
  from params p, generate_series(1, (select n from params)) as i
),
shaped as (
  select nb.*,
         a.action, a.category, a.target_type,
         a.category in ('creator_kontrak', 'invoice_pembayaran') as about_creator,
         nb.i % 97 = 0 as gone_creator,
         -- Whole-second moments, four rows to a moment, evenly over the span.
         first_at + make_interval(secs => floor(((i - 1) / 4) * 4 * span / n)) as at
  from numbered nb
  join actions a on a.idx = nb.action_idx
),
who as (
  select s.*,
         case
           when slot between 40 and 44 then 'system'
           when slot between 45 and 49 and about_creator and not gone_creator then 'creator'
           else 'admin'
         end as actor_kind,
         -- Creator entries take the creators in turn (15 creator actions a cycle), so every creator
         -- is named when rows >= 20 * creators / 15; a creator acting on their own entry is 1..10.
         case
           when slot between 45 and 49 and about_creator and not gone_creator then (i % 10) + 1
           else (cycle * 15 + action_idx - 4) % creators + 1
         end as creator_no,
         ((i - 1) / 3) % 40 + 1 as admin_no
  from shaped s
)
insert into audit_logs (
  id, occurred_at, actor_user_id, actor_name, actor_role, category, action,
  target_type, target_id, target_label, creator_id, old_values, new_values, note
)
select
  md5('tofly-perf-audit-' || i)::uuid,
  at,
  case actor_kind
    when 'system' then null
    when 'creator' then md5('tofly-perf-creator-user-' || creator_no)::uuid
    else md5('tofly-perf-actor-' || admin_no)::uuid
  end,
  case actor_kind
    when 'system' then 'Sistem'
    when 'creator' then 'Perf Creator ' || lpad(creator_no::text, 4, '0')
    when 'admin' then
      case when admin_no = 1 and i <= n / 2 then 'Perf Admin 01 Lama'
           else 'Perf Admin ' || lpad(admin_no::text, 2, '0') end
  end,
  case actor_kind
    when 'system' then 'system'
    when 'creator' then 'creator'
    else case when admin_no <= 3 then 'super_admin' else 'admin' end
  end,
  category,
  action,
  target_type,
  case
    when about_creator and gone_creator then md5('tofly-perf-gone-creator-' || (i % 5))::uuid::text
    when about_creator then md5('tofly-perf-creator-' || creator_no)::uuid::text
    else 'perf-target-' || i
  end,
  'Perf target ' || i,
  case
    when not about_creator then null
    when gone_creator then md5('tofly-perf-gone-creator-' || (i % 5))::uuid
    else md5('tofly-perf-creator-' || creator_no)::uuid
  end,
  case when action like '%_changed' then jsonb_build_object('nama', 'Lama ' || i) end,
  case when action like '%_changed' then jsonb_build_object('nama', 'Baru ' || i) end,
  case when i % 11 = 0 then 'Catatan uji beban ' || i end
from who
order by i;

commit;

-- The fixed facts k6 asserts against; a seed that cannot give them stops here.
do $$
declare
  creators_named int;
  actors_named int;
begin
  select count(distinct l.creator_id) into creators_named
  from audit_logs l join creators c on c.id = l.creator_id;
  select count(distinct actor_user_id) into actors_named from audit_logs;
  if creators_named <> current_setting('tofly_perf.creators')::int then
    raise exception 'only % of % creators are named; seed more rows', creators_named,
      current_setting('tofly_perf.creators');
  end if;
  if actors_named <> 50 then
    raise exception 'expected 50 actors (40 Admins, 10 creators), found %', actors_named;
  end if;
end
$$;

-- Planner statistics for the new rows, as autovacuum would eventually gather them.
analyze users;
analyze creators;
analyze audit_logs;

select count(*) as audit_logs_rows,
       count(*) filter (where actor_user_id is null) as sistem_rows,
       count(distinct creator_id) as distinct_creators,
       min(occurred_at) as oldest,
       max(occurred_at) as newest
from audit_logs;

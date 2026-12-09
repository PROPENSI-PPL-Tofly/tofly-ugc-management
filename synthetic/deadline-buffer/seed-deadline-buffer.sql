-- One synthetic creator with one live contract, for the Deadline Buffer synthetic check
-- (.github/workflows/deadline-buffer-synthetic.yml). Disposable `tofly_perf` database only.
--
-- The contract is drawn around today in Jakarta (the day the backend judges deadlines by):
-- it started 30 days ago and ends in 120 days, so with any buffer from 1 to 14 the scenario
-- can always pick a deadline that is valid, one that is too early and one that is too late.
-- Prints `<contract id> <start> <end>` for the scenario.
--
--   (from backend/, after the workflow copies it to backend/synthetic/)
--   psql "$MIGRATOR_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -f synthetic/seed-deadline-buffer.sql

\set ON_ERROR_STOP on

do $$
begin
  if current_database() <> 'tofly_perf' then
    raise exception 'refusing to seed %: only the disposable tofly_perf database', current_database();
  end if;
end $$;

with today as (
  select (now() at time zone 'Asia/Jakarta')::date as day
), creator_user as (
  insert into users (email, name, is_active)
  values ('synthetic-creator@synthetic.tofly.invalid', 'Synthetic Creator', true)
  returning id
), creator as (
  insert into creators (user_id, first_name, last_name)
  select id, 'Synthetic', 'Creator' from creator_user
  returning id
)
insert into contracts (creator_id, start_date, end_date, days_between, content_quota, fixed_rate, contract_type)
select creator.id, today.day - 30, today.day + 120, 7, 50, 0, 'regular'
from creator, today
returning id || ' ' || start_date || ' ' || end_date;

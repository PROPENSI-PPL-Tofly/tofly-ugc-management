-- SCRUM-330: a Super Admin changes the login email of a regular Admin, or their own, after a code
-- emailed to their own current address. Each row is one requested change and the code that can
-- approve it. The code is hashed together with the actor, the target and the new address, so it
-- approves this change and no other; apart from admin_confirmation_codes, whose code confirms a
-- session for 15 minutes instead.
create table admin_email_changes (
  id         uuid primary key default gen_random_uuid(),
  actor_id   uuid not null references users (id) on delete cascade,
  target_id  uuid not null references users (id) on delete cascade,
  -- The target's address when the change was asked for: confirming refuses once it has moved.
  old_email  citext not null,
  new_email  citext not null check (new_email <> old_email),
  code_hash  char(64) not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz(6) not null,
  -- Tries so far; the code is dead at five, like a sign-in or confirmation code.
  attempts   integer not null default 0 check (attempts between 0 and 5),
  used_at    timestamptz(6),
  created_at timestamptz(6) not null default now(),
  check (expires_at > created_at)
);

-- The hourly limit counts a Super Admin's rows of the last hour, and a new request retires theirs.
create index admin_email_changes_actor_created_idx
  on admin_email_changes (actor_id, created_at desc);

-- The account delete cascades through this, so the target needs its own index too.
create index admin_email_changes_target_idx on admin_email_changes (target_id);

-- The backend alone reads or writes changes, as with admin_confirmation_codes.
alter table admin_email_changes enable row level security;
revoke all on table admin_email_changes from anon, authenticated;

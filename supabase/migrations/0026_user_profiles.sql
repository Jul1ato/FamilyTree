-- User profiles — per-user display data that should not live on
-- auth.users (which is owned by the Supabase auth schema). Adds a
-- single column we actually care about today: display_name.
--
-- Why a separate table: auth.users is managed by the auth service and
-- arbitrary columns there are off-limits. user_metadata is editable by
-- the user themselves but unreadable across users without a SECURITY
-- DEFINER function. A dedicated public.profiles table with explicit
-- RLS gives us cross-user visibility (via existing RPCs) plus the
-- safety of a typed column we can constrain and index.
--
-- Cross-user visibility is intentionally NOT granted by row-level
-- policy here. The only public read path is via list_tree_members
-- (SECURITY DEFINER), which already enforces "caller is owner of the
-- tree" before returning anything. The public RLS allows only:
--   - SELECT own row
--   - UPDATE own row (display_name only — id is locked by FK + trigger)
-- INSERT happens via the auth-user trigger below, not by clients.

begin;

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  updated_at timestamptz not null default now(),
  -- Empty string is treated the same as NULL — "no display name set,
  -- fall back to email." The length cap matches the Person.name column
  -- so a display name never overflows the same UI components.
  constraint profiles_display_name_length check (
    display_name is null or char_length(display_name) between 1 and 60
  )
);

alter table profiles enable row level security;

create policy profiles_self_select on profiles
  for select
  using (id = (select auth.uid()));

create policy profiles_self_update on profiles
  for update
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Auto-create a row for each new auth user so the application never
-- has to handle "no profile row yet" as a separate case. Existing
-- users are backfilled at the bottom of this migration.
create or replace function ensure_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists profiles_after_auth_user_insert on auth.users;
create trigger profiles_after_auth_user_insert
after insert on auth.users
for each row execute function ensure_profile_for_new_user();

-- Bump updated_at on every UPDATE so the application can detect
-- profile-changed events if needed later.
create or replace function profiles_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on profiles;
create trigger profiles_touch
before update on profiles
for each row execute function profiles_touch_updated_at();

-- Backfill: every existing auth user gets a profile row.
insert into profiles (id)
select u.id from auth.users u
on conflict (id) do nothing;

-- Extend list_tree_members to return display_name alongside email.
-- The function signature changes (new column at the end), so we
-- drop + recreate. Callers will need to be redeployed in lockstep.
drop function if exists list_tree_members(uuid);

create or replace function list_tree_members(p_tree_id uuid)
returns table(
  user_id      uuid,
  email        text,
  display_name text,
  role         tree_role,
  added_at     timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from memberships m
    where m.tree_id = p_tree_id
      and m.user_id = (select auth.uid())
      and m.role = 'owner'
  ) then
    raise exception 'not owner' using errcode = '42501';
  end if;

  return query
    select
      m.user_id,
      u.email::text,
      p.display_name,
      m.role,
      m.added_at
    from memberships m
    join auth.users u on u.id = m.user_id
    left join profiles p on p.id = m.user_id
    where m.tree_id = p_tree_id
    order by m.added_at;
end;
$$;

commit;

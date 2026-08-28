-- Bio, location, and "this is me" — the rest of what a Skool-style
-- profile card needs, on top of the name/avatar 0075/0076 already read.
--
-- Bio and location are free text on `profiles`, same self-only RLS as
-- display_name, surfaced through the same list_tree_member_profiles RPC
-- (still never email). "This is me" is different in kind: it links a
-- member's account to a person NODE, and a person only exists inside one
-- tree, so it cannot live on the global `profiles` row — it goes on
-- `memberships`, which is already the per-(tree,user) row.
--
-- Writing it can't go through an RLS policy on memberships: that table's
-- UPDATE is owner-only (0003_rls.sql), and a "members may update their
-- own row" policy is row-level, not column-level — it would just as
-- happily let a member rewrite their own `role`. A SECURITY DEFINER
-- function that only ever touches `person_id` closes that gap the same
-- way list_tree_member_profiles closes the read side.

begin;

alter table profiles
  add column if not exists bio text
    constraint profiles_bio_length check (
      bio is null or char_length(bio) between 1 and 280
    ),
  add column if not exists location text
    constraint profiles_location_length check (
      location is null or char_length(location) between 1 and 80
    );

comment on column profiles.bio is
  'Short free-text intro, shown on the member profile page. Visible to members of trees you share — never to a non-member.';
comment on column profiles.location is
  'Free-text place, e.g. a city. Same visibility as bio.';

-- ─── "This is me" ────────────────────────────────────────────────────

alter table memberships
  add column if not exists person_id uuid references persons(id) on delete set null;

-- One account per person node. Partial so it costs nothing for the
-- (overwhelming majority of) rows that have never linked one, and so it
-- doubles as the index the FK's on-delete-set-null needs to find rows by
-- person_id without a seq scan.
create unique index if not exists memberships_person_id_key
  on memberships (person_id) where person_id is not null;

comment on column memberships.person_id is
  'The person node in THIS tree that this member is. Set only through set_my_person_link(); at most one member per person (memberships_person_id_key).';

create function set_my_person_link(p_tree_id uuid, p_person_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  -- A definer function bypasses the caller's RLS, so a person from a
  -- different tree (or a stale id) must be rejected explicitly here —
  -- nothing upstream of this check does it for us.
  if p_person_id is not null and not exists (
    select 1 from persons where id = p_person_id and tree_id = p_tree_id
  ) then
    raise exception 'person does not belong to this tree' using errcode = '22023';
  end if;

  -- Scoped to (p_tree_id, auth.uid()) rather than just auth.uid(): the
  -- membership row is per-tree, and this must never touch a row in
  -- another tree even if the caller is a member of several.
  update memberships
  set person_id = p_person_id
  where tree_id = p_tree_id and user_id = auth.uid();
  -- A duplicate claim surfaces as 23505 from memberships_person_id_key —
  -- left to bubble up rather than pre-checked, so it can't race.
end;
$$;

comment on function set_my_person_link(uuid, uuid) is
  'Lets a member link (or clear, with null) their own account to a person node in this tree. 42501 if not a member, 22023 if the person is not in this tree, 23505 if another member already claimed that person.';

revoke all on function set_my_person_link(uuid, uuid) from public, anon;
grant execute on function set_my_person_link(uuid, uuid) to authenticated;

-- ─── The roster RPC grows three columns ─────────────────────────────
--
-- DROP then CREATE, not CREATE OR REPLACE: a RETURNS TABLE shape change
-- is refused by "cannot change return type of existing function", and a
-- defaulted extra argument instead would silently create a second
-- overload (0073's scar tissue, repeated by 0076).
drop function if exists list_tree_member_profiles(uuid);

create function list_tree_member_profiles(p_tree_id uuid)
returns table (
  user_id      uuid,
  display_name text,
  avatar_path  text,
  bio          text,
  location     text,
  person_id    uuid,
  role         tree_role,
  added_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  return query
  select m.user_id, p.display_name, p.avatar_path, p.bio, p.location,
         m.person_id, m.role, m.added_at
  from memberships m
  left join profiles p on p.id = m.user_id
  where m.tree_id = p_tree_id
  order by m.added_at;
end;
$$;

comment on function list_tree_member_profiles(uuid) is
  'Roster for any member of the tree: name, avatar, bio, location, linked person, role, joined date. Never email — that stays owner/admin-only via list_tree_members (0030).';

revoke all on function list_tree_member_profiles(uuid) from public, anon;
grant execute on function list_tree_member_profiles(uuid) to authenticated;

commit;

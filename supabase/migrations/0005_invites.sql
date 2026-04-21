-- Tree invites.
--
-- Model: invite link. An owner generates a row with a cryptographically
-- random `code`; whoever opens `/invite/{code}` can accept and becomes
-- a member with the stored role. No email required — the code *is* the
-- capability.
--
-- Single-use: `accepted_by` + `accepted_at` are set on accept; accepting
-- again is a no-op. Expiry is stored for future pruning (UI respects it).

begin;

create table tree_invites (
  id           uuid primary key default uuid_generate_v4(),
  tree_id      uuid not null references trees(id) on delete cascade,
  code         text not null unique,              -- 32-byte random hex
  role         tree_role not null default 'viewer',
  created_by   uuid not null references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default (now() + interval '14 days'),
  accepted_by  uuid references auth.users(id) on delete set null,
  accepted_at  timestamptz
);

create index tree_invites_tree_idx
  on tree_invites (tree_id, created_at desc)
  where accepted_at is null;

alter table tree_invites enable row level security;

-- Read: owners of the tree see every invite. The invitee reads by
-- `code` via a SECURITY DEFINER RPC (below) that bypasses RLS — this
-- keeps us from having to make the row world-readable.
create policy tree_invites_select_owner on tree_invites for select
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role = 'owner'
    )
  );

-- Insert: only owners can create invites for their tree.
create policy tree_invites_insert on tree_invites for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role = 'owner'
    )
    and created_by = (select auth.uid())
  );

-- Delete (revoke): owners only.
create policy tree_invites_delete on tree_invites for delete
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role = 'owner'
    )
  );

-- No UPDATE policy — the accept path goes through the RPC below, which
-- runs as SECURITY DEFINER and sets accepted_by / accepted_at + inserts
-- the membership in one transaction.

-- ── accept RPC ─────────────────────────────────────────────────────────
-- Takes an invite code, inserts the membership for the current user,
-- marks the invite accepted. Returns the tree_id so the client can
-- redirect. Runs as security definer so the invitee doesn't need to be
-- able to see the invite row ahead of time; the code + not-accepted +
-- not-expired check *is* the authorization.

create or replace function accept_tree_invite(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite tree_invites%rowtype;
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_invite from tree_invites where tree_invites.code = accept_tree_invite.code;
  if not found then
    raise exception 'invite not found' using errcode = 'P0001';
  end if;
  if v_invite.accepted_at is not null then
    -- Already accepted: if it was THIS user, idempotent ok; else error.
    if v_invite.accepted_by = v_user then
      return v_invite.tree_id;
    end if;
    raise exception 'invite already used' using errcode = 'P0002';
  end if;
  if v_invite.expires_at < now() then
    raise exception 'invite expired' using errcode = 'P0003';
  end if;

  -- Grant membership. ON CONFLICT DO NOTHING so an existing member
  -- (e.g. invited twice) doesn't hit the PK collision.
  insert into memberships (tree_id, user_id, role)
  values (v_invite.tree_id, v_user, v_invite.role)
  on conflict (tree_id, user_id) do nothing;

  update tree_invites
     set accepted_by = v_user, accepted_at = now()
   where id = v_invite.id;

  return v_invite.tree_id;
end;
$$;

revoke all on function accept_tree_invite(text) from public;
grant execute on function accept_tree_invite(text) to authenticated;

-- ── peek RPC ───────────────────────────────────────────────────────────
-- Returns minimal info about an invite so the accept page can show
-- "Join {tree_name} as {role}" without exposing the full invites table.

create or replace function peek_tree_invite(code text)
returns table (
  tree_id uuid,
  tree_name text,
  role tree_role,
  expires_at timestamptz,
  accepted boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select i.tree_id, t.name, i.role, i.expires_at, (i.accepted_at is not null) as accepted
    from tree_invites i
    join trees t on t.id = i.tree_id
   where i.code = peek_tree_invite.code;
end;
$$;

revoke all on function peek_tree_invite(text) from public;
grant execute on function peek_tree_invite(text) to authenticated;

commit;

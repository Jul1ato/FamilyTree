-- Email-pinned, shorter-lived invites.
--
-- 1. tree_invites.invited_email (nullable): when set, only a user whose
--    auth email matches (case-insensitive) can accept the invite.
-- 2. Default invite lifetime drops from 14 days to 72 hours.
-- 3. accept_tree_invite enforces the email pin (errcode P0006).
-- 4. peek_tree_invite reports *whether* an invite is email-locked —
--    never the email itself.

begin;

alter table tree_invites add column if not exists invited_email text;

alter table tree_invites
  alter column expires_at set default (now() + interval '72 hours');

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
    if v_invite.accepted_by = v_user then
      return v_invite.tree_id;
    end if;
    raise exception 'invite already used' using errcode = 'P0002';
  end if;
  if v_invite.expires_at < now() then
    raise exception 'invite expired' using errcode = 'P0003';
  end if;

  -- Owners are assigned at tree creation only — never via invite.
  if v_invite.role = 'owner' then
    raise exception 'invite not found' using errcode = 'P0001';
  end if;

  -- Cannot accept your own invite link.
  if v_invite.created_by = v_user then
    raise exception 'cannot accept own invite' using errcode = 'P0004';
  end if;

  -- Email-pinned invite: the accepting account's email must match.
  if v_invite.invited_email is not null
     and lower(v_invite.invited_email) is distinct from lower(auth.email()) then
    raise exception 'invite is for a different email' using errcode = 'P0006';
  end if;

  -- Already a member — do not consume the invite.
  if exists (
    select 1 from memberships
     where tree_id = v_invite.tree_id and user_id = v_user
  ) then
    raise exception 'already a member' using errcode = 'P0005';
  end if;

  insert into memberships (tree_id, user_id, role)
  values (v_invite.tree_id, v_user, v_invite.role);

  update tree_invites
     set accepted_by = v_user, accepted_at = now()
   where id = v_invite.id;

  return v_invite.tree_id;
end;
$$;

revoke all on function accept_tree_invite(text) from public;
grant execute on function accept_tree_invite(text) to authenticated;

-- Return type changes (new email_locked column) — must drop first.
drop function if exists peek_tree_invite(text);

create function peek_tree_invite(code text)
returns table (
  tree_id uuid,
  tree_name text,
  role tree_role,
  expires_at timestamptz,
  accepted boolean,
  email_locked boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  select i.tree_id,
         t.name,
         i.role,
         i.expires_at,
         (i.accepted_at is not null) as accepted,
         (i.invited_email is not null) as email_locked
    from tree_invites i
    join trees t on t.id = i.tree_id
   where i.code = peek_tree_invite.code;
end;
$$;

revoke all on function peek_tree_invite(text) from public;
grant execute on function peek_tree_invite(text) to anon;
grant execute on function peek_tree_invite(text) to authenticated;
grant execute on function peek_tree_invite(text) to service_role;

commit;

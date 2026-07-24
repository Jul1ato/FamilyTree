-- Block accepting an invite you created, and accepting when already a member.
-- App-layer checks in acceptInvite() also enforce this; this is defense in depth.

begin;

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

commit;

begin;

-- Separate from editable profiles: clients cannot forge a timestamp or
-- accidentally trigger profile-change work on every heartbeat.
create table public.member_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null
);
alter table public.member_presence enable row level security;
revoke all on public.member_presence from public, anon, authenticated;

create function public.touch_member_presence()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  insert into public.member_presence (user_id, last_seen_at)
  values (caller, now())
  on conflict (user_id) do update set last_seen_at = excluded.last_seen_at
  where member_presence.last_seen_at < now() - interval '20 seconds';
end;
$$;

create function public.list_tree_member_presence(p_tree_id uuid)
returns table (user_id uuid, last_seen_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null or not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;
  return query
    select m.user_id, p.last_seen_at
    from public.memberships m
    left join public.member_presence p on p.user_id = m.user_id
    where m.tree_id = p_tree_id;
end;
$$;

revoke all on function public.touch_member_presence() from public, anon;
revoke all on function public.list_tree_member_presence(uuid) from public, anon;
grant execute on function public.touch_member_presence() to authenticated;
grant execute on function public.list_tree_member_presence(uuid) to authenticated;
commit;

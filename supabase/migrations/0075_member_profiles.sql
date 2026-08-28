-- Member profiles: let one member see who another member is.
--
-- The app has had `profiles.display_name` since 0026, and the account
-- page has let people set it for just as long — its help text even
-- promises "Shown to other members of trees you share." That promise
-- was never actually kept. `profiles` is self-select-only, `memberships`
-- returns only your own rows (0003), and `list_tree_members` is
-- owner/admin-gated and returns email addresses, so it cannot be handed
-- to a viewer. The only name a plain member could read about a peer was
-- the write-time snapshot on `change_log.actor_name` — which is null for
-- anyone who edited before setting a name, and stays null forever after
-- they set one, by design (0047: renaming yourself doesn't rewrite
-- history).
--
-- In this database that is not a corner case: the single busiest actor
-- has 243 of the tree's 393 logged changes and a null snapshot on every
-- one of them, so they read as "A member" everywhere.
--
-- Two functions, both SECURITY DEFINER because change_log has RLS on
-- with zero policies and both `profiles` and `memberships` are
-- self-scoped. Neither returns an email: that stays owner/admin-only
-- through list_tree_members (0030), and keeping it out of here is the
-- reason this is a new function rather than a widened one.

begin;

-- ─── Who is in this tree ────────────────────────────────────────────
--
-- Role and joined-date become visible to peers, which is genuinely new
-- — both were owner/admin-only until now. Deliberate: a profile that
-- can't say whether someone is an editor or a viewer, or when they
-- arrived, is a page with nothing on it. Email is the line that does
-- not move.
create or replace function list_tree_member_profiles(p_tree_id uuid)
returns table (
  user_id      uuid,
  display_name text,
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
  select m.user_id, p.display_name, m.role, m.added_at
  from memberships m
  left join profiles p on p.id = m.user_id
  where m.tree_id = p_tree_id
  order by m.added_at;
end;
$$;

comment on function list_tree_member_profiles(uuid) is
  'Roster for any member of the tree: name, role, joined date. Never email — that stays owner/admin-only via list_tree_members (0030).';

revoke all on function list_tree_member_profiles(uuid) from public, anon;
grant execute on function list_tree_member_profiles(uuid) to authenticated;

-- ─── One member's activity, bucketed by day ─────────────────────────
--
-- The three gates below are copied verbatim from list_tree_change_actors
-- (0073) and must stay that way. Per-day counts are exactly the kind of
-- aggregate 0073's comment warns about: without the medical and both
-- hidden-endpoint conjuncts, a count of "3 changes on the 14th" is a
-- side-channel telling the reader that someone touched a record they are
-- not allowed to see.
--
-- Days are the READER's days. The server has no idea what timezone the
-- reader is in (locale is a cookie, the clock is not), which is why the
-- feed's own period filter is a rolling window rather than a calendar
-- day. A heatmap has no such luxury — it is calendar squares — so the
-- caller passes its timezone and the bucketing happens here, where
-- Postgres knows the DST history for it. An unknown name falls back to
-- UTC rather than raising: a wrong-by-an-hour square is a far better
-- outcome than a profile page that 500s.
create or replace function member_activity_days(
  p_tree_id uuid,
  p_actor   uuid,
  p_from    timestamptz,
  p_tz      text default 'UTC'
)
returns table (
  day          date,
  change_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text := coalesce(
    (select name from pg_timezone_names where name = p_tz),
    'UTC'
  );
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  return query
  select
    (cl.created_at at time zone v_tz)::date as day,
    count(*)
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    and cl.actor_id is not distinct from p_actor
    and (p_from is null or cl.created_at >= p_from)
    and (
      cl.entity_type not in ('medical_document', 'medical_condition')
      or ((select can_manage_privacy(p_tree_id)) and (select public.mfa_satisfied()))
    )
    and (not coalesce(p.hidden, cl.person_hidden) or (select can_manage_privacy(p_tree_id)))
    and (not coalesce(p2.hidden, cl.related_person_hidden) or (select can_manage_privacy(p_tree_id)))
  group by 1
  order by 1;
end;
$$;

comment on function member_activity_days(uuid, uuid, timestamptz, text) is
  'Per-day change counts for one actor, gated exactly like list_tree_changes (0073). Buckets in the caller''s timezone; unknown zone falls back to UTC.';

revoke all on function member_activity_days(uuid, uuid, timestamptz, text) from public, anon;
grant execute on function member_activity_days(uuid, uuid, timestamptz, text) to authenticated;

commit;

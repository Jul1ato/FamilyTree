-- Filters and search for the History feed.
--
-- list_tree_changes (0047, redefined 0049, redefined again 0051) has
-- taken no parameters beyond a person filter since it was written. The
-- UI has grown a search box, a category picker, an actor picker and a
-- period picker; none of them can work as a client-side filter over 50
-- loaded rows, because the row the reader is looking for is usually not
-- on the loaded page. This migration is the RPC catching up.
--
-- ─── Why DROP, not CREATE OR REPLACE ───────────────────────────────────
--
-- Appending defaulted parameters with CREATE OR REPLACE does not widen
-- the existing function — Postgres identifies a function by its full
-- argument signature, so `CREATE OR REPLACE FUNCTION f(a, b, c, d, e,
-- ...new)` alongside the live `f(a, b, c, d, e)` creates a SECOND
-- overload. A caller that still supplies exactly five named arguments
-- (last week's deployed frontend, mid-rollout) would then match both
-- overloads — the new one via its defaults — and Postgres raises
-- `42725 function is not unique`, which is a hard failure on every
-- History page load until the deploy finishes. DROP + CREATE in one
-- transaction removes that ambiguity: there is exactly one
-- `list_tree_changes` at every instant, and a five-argument caller
-- resolves against it cleanly either before or after this migration,
-- because the new parameters all default to null (no filter applied).

begin;

-- Accent-folding search ("jose" must find "José") — contrib module, not
-- bundled with pg_trgm. `extensions` schema mirrors 0060's placement
-- reasoning: hosted Supabase installs new extensions there by default,
-- while a from-scratch local cluster has no such schema until something
-- creates it.
create schema if not exists extensions;
create extension if not exists unaccent schema extensions;

drop function if exists list_tree_changes(uuid, uuid, timestamptz, uuid, int);

create function list_tree_changes(
  p_tree_id        uuid,
  p_person_id      uuid        default null,
  p_before_created timestamptz default null,
  p_before_id      uuid        default null,
  p_limit          int         default 50,
  -- New in 0073. All default to null (no filter) so a caller passing
  -- only the original five arguments behaves exactly as before.
  p_actor          uuid        default null,
  p_kinds          text[]      default null,  -- entity_type values; category→kind mapping lives in lib/changes/filters.ts
  p_actions        text[]      default null,  -- action values (insert/update/delete/import); no UI control yet
  p_from           timestamptz default null,  -- inclusive lower bound on created_at
  p_to             timestamptz default null,  -- exclusive upper bound on created_at
  p_q              text        default null   -- free-text search
)
returns table (
  id                  uuid,
  actor_id            uuid,
  actor_name          text,
  is_self             boolean,
  entity_type         text,
  entity_id           uuid,
  person_id           uuid,
  person_name         text,
  related_person_id   uuid,
  related_person_name text,
  entity_label        text,
  action              text,
  changes             jsonb,
  is_sensitive        boolean,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
  -- Trimmed and length-capped so an unbounded ILIKE pattern can never be
  -- the caller's lever on this query's cost. LIKE's three metacharacters
  -- are escaped in the order that keeps the escaping itself correct:
  -- backslash first (or escaping % and _ would double-escape the
  -- backslashes just introduced for them), then % and _. A caller
  -- searching for a literal "50%" gets a literal "50%", not a wildcard.
  v_q text := nullif(
    replace(replace(replace(left(btrim(coalesce(p_q, '')), 100),
      '\', '\\'), '%', '\%'), '_', '\_'),
    ''
  );
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  if (p_before_created is null) <> (p_before_id is null) then
    raise exception 'pagination cursor needs both p_before_created and p_before_id'
      using errcode = '22023';
  end if;

  return query
  select
    cl.id,
    cl.actor_id,
    cl.actor_name,
    coalesce(cl.actor_id = (select auth.uid()), false) as is_self,
    cl.entity_type,
    cl.entity_id,
    cl.person_id,
    cl.person_name,
    cl.related_person_id,
    cl.related_person_name,
    cl.entity_label,
    cl.action,
    case when cl.is_sensitive then null else cl.changes end,
    cl.is_sensitive,
    cl.created_at
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    and (p_person_id is null or cl.person_id = p_person_id)
    and (
      cl.entity_type not in ('medical_document', 'medical_condition')
      or (
        (select can_manage_privacy(p_tree_id))
        and (select public.mfa_satisfied())
      )
    )
    and (
      not coalesce(p.hidden, cl.person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    and (
      not coalesce(p2.hidden, cl.related_person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    -- ── 0073 filters — all AND-compose with the gates above and with
    -- each other, so a search box can never surface a row the reader
    -- was not already going to be shown. ──
    and (p_actor is null or cl.actor_id = p_actor)
    and (p_kinds is null or cl.entity_type = any(p_kinds))
    and (p_actions is null or cl.action = any(p_actions))
    and (p_from is null or cl.created_at >= p_from)
    and (p_to is null or cl.created_at < p_to)
    -- q reaches only the columns the viewer is already shown elsewhere
    -- on the row — never `changes`, where a sensitive or hidden edit's
    -- actual values live. entity_label carries an extra `not
    -- is_sensitive` guard: no sensitive row writes one today, but a
    -- future entity type that forgot to null it must not become
    -- searchable by that omission.
    and (
      v_q is null
      or unaccent(coalesce(cl.person_name, ''))
           ilike '%' || unaccent(v_q) || '%'
      or unaccent(coalesce(cl.related_person_name, ''))
           ilike '%' || unaccent(v_q) || '%'
      or unaccent(coalesce(cl.actor_name, ''))
           ilike '%' || unaccent(v_q) || '%'
      or (
        not cl.is_sensitive
        and unaccent(coalesce(cl.entity_label, ''))
              ilike '%' || unaccent(v_q) || '%'
      )
    )
    and (
      p_before_created is null
      or (cl.created_at, cl.id) < (p_before_created, p_before_id)
    )
  order by cl.created_at desc, cl.id desc
  limit v_limit;
end;
$$;

comment on function list_tree_changes(
  uuid, uuid, timestamptz, uuid, int, uuid, text[], text[], timestamptz, timestamptz, text
) is 'Change feed for a tree, filterable by actor/kind/action/period/search (0073). Medical entries require can_manage_privacy AND a satisfied second factor (0051).';

revoke all on function list_tree_changes(
  uuid, uuid, timestamptz, uuid, int, uuid, text[], text[], timestamptz, timestamptz, text
) from public, anon;
grant execute on function list_tree_changes(
  uuid, uuid, timestamptz, uuid, int, uuid, text[], text[], timestamptz, timestamptz, text
) to authenticated;

-- ─── Who has edited this tree ───────────────────────────────────────
--
-- Backs both the actor filter dropdown and the header's contributor
-- stat. Same three gates as the feed (member, medical, both hidden
-- endpoints) so an actor whose only edits concern people the caller
-- can't see never surfaces in the dropdown — the count would otherwise
-- be a side-channel for "someone touched a hidden record".
create or replace function list_tree_change_actors(p_tree_id uuid)
returns table (
  actor_id     uuid,
  actor_name   text,
  change_count bigint,
  last_at      timestamptz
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
  select
    cl.actor_id,
    -- Latest snapshot wins: a member who has since renamed themselves
    -- is listed under the name they currently go by, matching the
    -- rest of the feed (actorName() in lib/changes/sentence.ts).
    (array_agg(cl.actor_name order by cl.created_at desc, cl.id desc))[1],
    count(*),
    max(cl.created_at)
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    and (
      cl.entity_type not in ('medical_document', 'medical_condition')
      or (
        (select can_manage_privacy(p_tree_id))
        and (select public.mfa_satisfied())
      )
    )
    and (
      not coalesce(p.hidden, cl.person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    and (
      not coalesce(p2.hidden, cl.related_person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
  group by cl.actor_id
  order by max(cl.created_at) desc;
end;
$$;

comment on function list_tree_change_actors(uuid) is
  'Per-actor change counts for a tree, gated exactly like list_tree_changes (0073).';

revoke all on function list_tree_change_actors(uuid) from public, anon;
grant execute on function list_tree_change_actors(uuid) to authenticated;

commit;

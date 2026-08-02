-- Medical conditions must respect the hidden-person privacy flag.
--
-- 0038 gated both medical RPCs on RLS alone (is_tree_member), which is
-- the *tree* boundary. It missed the *person* boundary that
-- 0017_person_hidden.sql introduced: a person marked hidden is invisible
-- to everyone below owner/admin, and get_tree_payload_slim goes out of
-- its way to drop those rows (and their relations) server-side.
--
-- The medical RPCs never got the same filter, so
--   GET /api/trees/{id}/medical
--   GET /api/persons/{hiddenPersonId}/medical
-- returned condition names, onset data and free-text notes for hidden
-- persons to any tree member. HealthReport.tsx drops those rows at
-- render time because the person is absent from the payload, but the
-- JSON had already crossed the wire — devtools or curl sees it.
--
-- Fix: join persons and apply the same rule as the payload RPC —
-- hidden rows are visible only when can_manage_privacy(tree_id).
-- Computed once in a CTE rather than per row, mirroring the `effective`
-- pattern in 0017.
--
-- Nothing is deleted or changed; this only narrows what is returned.

begin;

create or replace function get_person_medical_conditions(p_person_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with visible as (
    select p.id, p.tree_id
    from persons p
    where p.id = p_person_id
      and (not p.hidden or can_manage_privacy(p.tree_id))
  )
  select coalesce(
    json_agg(
      json_build_object(
        'id',            c.id,
        'category',      c.category::text,
        'conditionName', c.condition_name,
        'onsetAge',      c.onset_age,
        'onsetDate',     c.onset_date,
        'notes',         nullif(c.notes, ''),
        'updatedAt',     c.updated_at
      )
      order by c.onset_date asc nulls last, c.created_at asc
    ),
    '[]'::json
  )
  from medical_conditions c
  join visible v on v.id = c.person_id and v.tree_id = c.tree_id;
$$;

create or replace function get_tree_medical_conditions(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with effective as (
    select can_manage_privacy(p_tree_id) as include_hidden
  )
  select coalesce(
    json_agg(
      json_build_object(
        'id',            c.id,
        'personId',      c.person_id,
        'category',      c.category::text,
        'conditionName', c.condition_name,
        'onsetAge',      c.onset_age,
        'onsetDate',     c.onset_date,
        'notes',         nullif(c.notes, ''),
        'updatedAt',     c.updated_at
      )
      order by c.onset_date asc nulls last, c.created_at asc
    ),
    '[]'::json
  )
  from medical_conditions c
  join persons p on p.id = c.person_id and p.tree_id = c.tree_id
  cross join effective e
  where c.tree_id = p_tree_id
    and (e.include_hidden or not p.hidden);
$$;

commit;

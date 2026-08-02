-- Enforce the hidden-person boundary for medical data in RLS, not just
-- in the two read RPCs.
--
-- 0041 filtered get_person_medical_conditions and get_tree_medical_
-- conditions, which fixed the app's own endpoints. It did not fix the
-- table. `medical_conditions_select` is still plain is_tree_member()
-- (0038:57), the `public` schema is exposed to PostgREST
-- (supabase/config.toml), and the browser holds a real session against
-- a public anon key (apps/web/lib/supabase/client.ts) — so any member
-- could simply ask PostgREST directly:
--
--   GET /rest/v1/medical_conditions?select=*&tree_id=eq.<tree>
--
-- and read condition names, onset data and free-text notes for hidden
-- persons. That is the same "devtools or curl" threat 0041's own header
-- names, so 0041 was necessary but not sufficient.
--
-- Fix: put the rule in the select policy, which every read path goes
-- through — PostgREST, the RPCs, the server actions' existence probes,
-- and readMedicalConditionRow alike. 0041's RPC-level filter then
-- becomes redundant but harmless, and is left in place as defense in
-- depth.
--
-- Nothing is deleted. This only narrows who can read which rows; the
-- rows themselves are untouched.

begin;

-- ─── Visibility helper ─────────────────────────────────────────────────
--
-- SECURITY DEFINER for the same reason 0002_rls_perf.sql made the other
-- RLS helpers definer: a policy expression that reads `persons` directly
-- would itself be subject to persons' RLS, and the nested policy check
-- runs per row. Definer + stable lets the planner cache it.
--
-- Returns false for a person that doesn't exist, so a dangling row (not
-- reachable today — 0038's composite FK forbids it) fails closed.
--
-- The is_tree_member() conjunct is not redundant with the policy's own
-- membership check. `public` is exposed to PostgREST, so this function
-- is directly callable as /rest/v1/rpc/medical_person_visible; without
-- it, a stranger holding a person uuid could use the boolean as an
-- existence oracle for trees they have nothing to do with. With it, a
-- non-member gets false for every input.

create or replace function medical_person_visible(p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from persons p
    where p.id = p_person_id
      and is_tree_member(p.tree_id)
      and (not p.hidden or can_manage_privacy(p.tree_id))
  );
$$;

-- Grants are deliberately left at the default, matching is_tree_member /
-- can_write_tree / can_manage_privacy. Revoking from anon looks safer
-- but isn't: PostgREST evaluates the policy as `anon` for a caller with
-- no session, and the ACL check happens at expression-init time — before
-- the AND can short-circuit — so a revoke turns every logged-out or
-- expired-session request to the medical endpoints into a 500 carrying
-- this function's name, where it used to be a clean empty list. The
-- is_tree_member conjunct above is what makes anon access harmless.

-- ─── Tightened select policy ───────────────────────────────────────────
--
-- Membership still gates the tree boundary; the new conjunct adds the
-- person boundary.

drop policy if exists medical_conditions_select on medical_conditions;

create policy medical_conditions_select on medical_conditions for select
  using (
    is_tree_member(tree_id)
    and medical_person_visible(person_id)
  );

-- ─── Split the write policy so it stops granting SELECT ────────────────
--
-- 0038 wrote the write rule as a single `for all` policy. Postgres
-- applies a FOR ALL policy's USING clause to SELECT as well, and
-- OR-combines permissive policies, so the effective read filter was:
--
--   can_write_tree(tree_id) OR (is_tree_member(...) AND medical_person_visible(...))
--
-- can_write_tree is true for owner/admin/**editor**, so every editor
-- short-circuited the new conjunct and kept reading hidden persons'
-- rows. Tightening the select policy alone protected only viewers — the
-- one role the write policy excludes.
--
-- Splitting into per-command policies confines the write rule to writes.
-- Identical permissions, minus the accidental read grant. INSERT ...
-- RETURNING on a hidden person fails closed with 42501, which
-- createMedicalCondition already maps to a clean "You don't have
-- permission" message.
--
-- All three carry the person conjunct explicitly rather than leaning on
-- the select policy. A filtered statement is indeed constrained by what
-- the caller can read, but an UNfiltered one isn't: `DELETE FROM
-- medical_conditions` with no WHERE — reachable as an unfiltered
-- DELETE /rest/v1/medical_conditions — destroyed hidden persons' rows
-- for an editor who cannot read them. Destroying genealogical data a
-- caller isn't allowed to see is the worst version of this bug, so the
-- delete rule states the boundary itself.

-- The WITH CHECK clauses repeat medical_person_visible so the person
-- boundary is symmetric. Without it an editor could still INSERT onto a
-- hidden person via raw PostgREST with `Prefer: return=minimal` (no
-- RETURNING, so nothing is read back and the select policy never fires)
-- — writing into a compartment they cannot read.

drop policy if exists medical_conditions_write on medical_conditions;
drop policy if exists medical_conditions_insert on medical_conditions;
drop policy if exists medical_conditions_update on medical_conditions;
drop policy if exists medical_conditions_delete on medical_conditions;

create policy medical_conditions_insert on medical_conditions for insert
  with check (can_write_tree(tree_id) and medical_person_visible(person_id));

create policy medical_conditions_update on medical_conditions for update
  using (can_write_tree(tree_id))
  with check (can_write_tree(tree_id) and medical_person_visible(person_id));

create policy medical_conditions_delete on medical_conditions for delete
  using (can_write_tree(tree_id) and medical_person_visible(person_id));

-- ─── Materialize 0041's CTE ────────────────────────────────────────────
--
-- 0041 claimed its `effective` CTE evaluated can_manage_privacy once,
-- mirroring 0017. It doesn't: 0017's CTE is referenced twice so Postgres
-- leaves it alone, while 0041's is referenced once, gets inlined, and
-- the function lands in the persons scan filter — measured at 150 calls
-- (once per person) on a 150-person / 506-condition tree. `as
-- materialized` restores the intent: 1 call. Behaviour is identical
-- either way; this is purely cost.

create or replace function get_tree_medical_conditions(p_tree_id uuid)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with effective as materialized (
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

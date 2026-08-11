-- Tree creation has been impossible through the app since 0002/0003
-- tightened the policies. Every path — createEmptyTree
-- (apps/web/app/trees/actions.ts:93), createTreeFromHzb
-- (apps/web/app/trees/import/actions.ts:155) and createTreeFromGedcom
-- (:380) — issues the same statement with the USER's client:
--
--     insert into trees (name, owner_id) values (…) returning id
--
-- and it fails with
--     new row violates row-level security policy for table "trees"
--
-- Two independent, deterministic blockers, both dating to 0002/0003:
--
--  1. RETURNING. `.select("id")` sets Prefer: return=representation, so
--     PostgREST emits INSERT … RETURNING. When an INSERT has a RETURNING
--     clause, Postgres attaches the table's SELECT policies to the plan
--     as WITH CHECK options and evaluates them in ExecInsert — before
--     the tuple is even written, and long before AFTER ROW triggers,
--     which are queued and fired when the whole query ends. trees_select
--     (0002:69) demands a membership row that the AFTER trigger has not
--     created yet and structurally cannot have created yet. This is the
--     error above; it names "trees" because permissive policies are
--     OR'd into one unnamed check, so the INSERT check and the
--     RETURNING check produce identical messages.
--
--  2. The trigger itself. ensure_owner_membership (0001:50) is SECURITY
--     INVOKER, so its `insert into memberships … 'owner'` runs as
--     `authenticated` under memberships_insert (0003:31), which requires
--     a pre-existing owner membership for that same tree. Unsatisfiable
--     for a tree created one statement ago. 0001's own comment says the
--     trigger exists "so RLS works immediately after tree creation" —
--     being invoker defeats exactly that.
--
-- Both must be fixed; neither alone is sufficient. Fixing only the
-- trigger leaves the RETURNING check failing identically; fixing only
-- the policy moves the failure to `… for table "memberships"`.
--
-- Purely corrective. No data is read, moved or deleted.

begin;

-- ─── 1. The trigger that bootstraps the owner membership ──────────────
--
-- SECURITY DEFINER, matching every other membership-writing function in
-- this schema: accept_tree_invite (0005:75, 0029:178, 0031:9, 0039) is
-- definer for the identical reason — "so the invitee doesn't need to be
-- a member already". This is the one that was left behind.
--
-- Why it cannot be abused:
--   * It returns pseudo-type `trigger`, so it cannot be called directly
--     (plpgsql: "trigger functions can only be called as triggers") and
--     PostgREST cannot expose it as an RPC. Attaching it to another
--     table needs TRIGGER privilege, i.e. table ownership, which
--     `authenticated` does not have. The one and only execution path is
--     the AFTER INSERT trigger on trees.
--   * On that path trees_insert (0001:260) has already forced
--     owner_id = auth.uid(), so new.owner_id is always the caller.
--   * new.id names a row that did not exist before this statement (PK),
--     and memberships.tree_id's FK to trees(id) is not deferrable, so no
--     membership row can pre-exist for it. The ON CONFLICT branch is
--     therefore unreachable on INSERT; it is kept for parity with 0033's
--     healing intent.
--   * AFTER INSERT only. trees.owner_id is not immutable (0033 protects
--     the owner's membership row, not the column), but rewriting it
--     later never re-fires this trigger, and rewriting it at all
--     requires already holding role='owner' on that tree.
--
-- So the most it can ever grant is: the user who just created an empty
-- tree owns it. Strictly less than what trees_insert already allows.
--
-- Schema-qualified in both the signature and the body, with pg_temp last
-- in search_path: this is the first definer function in the schema that
-- WRITES, so it earns the stricter form (an unqualified relation name
-- would search pg_temp first, which is theoretically maskable by a
-- same-named temp table).

create or replace function public.ensure_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.memberships (tree_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (tree_id, user_id) do update set role = 'owner';
  return new;
end $$;

comment on function public.ensure_owner_membership() is
  'AFTER INSERT trigger on trees: creates the tree owner''s membership row. SECURITY DEFINER because memberships_insert (0003) requires a pre-existing owner membership for the same tree, which is unsatisfiable for a tree created one statement earlier. Safe because the only way to reach it is an INSERT on trees, and trees_insert forces owner_id = auth.uid(), so it can only ever make the caller owner of a tree the caller just created.';

-- ─── 2. trees_select ──────────────────────────────────────────────────
--
-- Adds one disjunct: a tree is readable by the user recorded as its
-- owner. Keyed on the caller's own uid, so it can only ever add rows the
-- caller already owns — it cannot surface anyone else's tree.
--
-- In steady state it adds nothing at all: 0033's heal plus the trigger
-- above guarantee every trees.owner_id also holds an owner membership,
-- so the second disjunct already covers everything the first matches.
-- The disjunct is load-bearing for exactly one moment — inside the
-- INSERT statement, between the RETURNING check and the AFTER trigger.
--
-- No UI surface changes: /trees lists trees by joining out of
-- memberships (apps/web/app/trees/page.tsx:48) and /t/[treeId]
-- notFound()s without a membership row (layout.tsx:122-136).
-- get_tree_payload / _slim / get_person_details read persons and
-- relations, whose policies key on memberships, so the payload is
-- untouched; branch shares (0061) key on memberships too.
--
-- (select auth.uid()) stays wrapped so it remains an InitPlan (0002).

drop policy if exists trees_select on trees;
create policy trees_select on trees for select
  using (
    owner_id = (select auth.uid())
    or id in (
      select tree_id from memberships where user_id = (select auth.uid())
    )
  );

-- ─── 3. Invariant safety net ──────────────────────────────────────────
--
-- A no-op today (prod has one tree and it has its owner membership).
-- Same statement 0033 used; here it guarantees the disjunct added above
-- really is redundant for every existing row, so nothing about who can
-- read what changes for data that already exists.

insert into memberships (tree_id, user_id, role)
select t.id, t.owner_id, 'owner'
from trees t
where not exists (
  select 1 from memberships m
  where m.tree_id = t.id and m.user_id = t.owner_id
)
on conflict (tree_id, user_id) do update set role = 'owner';

commit;

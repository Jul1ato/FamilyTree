-- Regression fixtures for tree creation RLS (migration 0066).
--
-- This file is NEVER auto-applied. `supabase db push` only runs
-- migrations/; this directory is run by hand, against a scratch database,
-- as part of the verification drill:
--
--   psql "$SCRATCH_DB" -f supabase/tests/tree_creation_rls.sql
--
-- It exists because the app's own test suite mocks @supabase/supabase-js
-- outright and can never execute a real Postgres policy — this bug (tree
-- creation was impossible through the app since 0002/0003, and nothing
-- caught it) is the proof that something needs to. See 0066 for the
-- full diagnosis: two blockers, RETURNING evaluating trees_select before
-- the AFTER trigger runs, and the trigger itself being SECURITY INVOKER.
--
-- Requires the offline local-postgres harness described in this repo's
-- notes: brew-installed postgresql@16, auth/storage schema stubs (roles
-- anon/authenticated/service_role, auth.users, auth.uid()/role()/jwt()
-- reading request.jwt.claims, schema usage + function execute grants on
-- auth to anon/authenticated), then migrations 0001…0066 applied in
-- filename sort order, THEN this file. Two real rows in auth.users are
-- required first — the policies under test don't join back to
-- auth.users, so any two distinct uuids work:
--
--   insert into auth.users (id, email) values
--     ('33333333-3333-3333-3333-333333333333', 'probe-a@example.com'),
--     ('44444444-4444-4444-4444-444444444444', 'probe-b@example.com');
--
-- Run it BEFORE applying 0066 too: gate 1 must fail with exactly
-- `new row violates row-level security policy for table "trees"` — that
-- is the deterministic proof of the diagnosis, not just of the fix.
--
-- Everything lives in ONE transaction that ends in ROLLBACK, same as
-- decode_genealogy_date_regression.sql: this file is meant to be run
-- repeatedly against a long-lived scratch database, so nothing it does
-- may leave a row behind.

\set ON_ERROR_STOP off

begin;

-- A decoy tree, owned by user B, seeded as the unrestricted migration
-- role before any impersonation starts. Gives gates 4/6 a concrete
-- target that user A must never be able to touch or see.
insert into trees (id, name, owner_id) values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '__decoy__', '44444444-4444-4444-4444-444444444444');

set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

\echo ''
\echo '── gate 0: identity ──'
select current_user as role_now, auth.uid() as uid_now;

\echo ''
\echo '── gate 1: the exact statement PostgREST emits for .insert({name,owner_id}).select("id").single() ──'
\echo '   (expect 1 row after 0066; expect the RLS error on "trees" before it)'
with pgrst_source as (
  insert into trees (name, owner_id)
  values ('__rls_probe__', auth.uid())
  returning *
)
select id as probe_tree_id, name, owner_id from pgrst_source \gset probe_

\echo ''
\echo '── gate 2: the AFTER trigger bootstrapped the owner membership (expect 1 row, role=owner) ──'
select tree_id, user_id, role from memberships where tree_id = :'probe_probe_tree_id';

\echo ''
\echo '── gate 3: the new tree is readable by its owner (expect 1 row) ──'
select id, name, owner_id from trees where id = :'probe_probe_tree_id';

\echo ''
\echo '── gate 4: cannot create a tree owned by someone else (expect ERROR on "trees") ──'
savepoint neg1;
insert into trees (name, owner_id) values ('__theft__', '44444444-4444-4444-4444-444444444444');
rollback to savepoint neg1;

\echo ''
\echo '── gate 5: cannot self-insert an owner membership row on a tree you do not own ──'
\echo '   (expect ERROR — either an RLS denial or "infinite recursion detected in policy'
\echo '   for relation memberships"; the latter is a separate, pre-existing quirk in the'
\echo '   0030 memberships_insert policy, unrelated to 0066 — no app code path has ever'
\echo '   inserted into memberships directly, so it has never been exercised in prod.'
\echo '   Either way this must be a hard failure, never a successful insert.)'
savepoint neg2;
insert into memberships (tree_id, user_id, role)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', auth.uid(), 'owner');
rollback to savepoint neg2;

\echo ''
\echo '── gate 6: the decoy tree (owned by someone else) stays invisible (expect 0) ──'
select count(*) as visible_foreign_trees
from trees where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

\echo ''
\echo '── gate 7: visible trees == this caller''s own memberships (expect equal) ──'
select (select count(*) from trees) as visible_trees,
       (select count(*) from memberships where user_id = auth.uid()) as my_memberships;

reset role;

-- Nothing above may survive the file — including the decoy tree and the
-- probe tree from gate 1.
rollback;

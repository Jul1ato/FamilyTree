-- Regression fixtures for record_hints / record_hint_scans RLS and the
-- list_hint_scan_candidates() candidate function (migration 0067).
--
-- This file is NEVER auto-applied. `supabase db push` only runs
-- migrations/; this directory is run by hand, against a scratch database,
-- as part of the verification drill:
--
--   psql "$SCRATCH_DB" -f supabase/tests/record_hints_rls.sql
--
-- record_hints has no insert or delete policy at all — the cron writes
-- with the service role, and a dismissed row must never be resurrectable
-- by anyone with a browser session. What this file proves is narrower
-- and just as load-bearing: a member can see and decide a hint on their
-- own tree, cannot see one on somebody else's, cannot rewrite what the
-- cron found (score/summary are outside the column grant), cannot decide
-- on another member's behalf, and the candidate function used by the
-- nightly scan is reachable only by service_role and excludes exactly
-- the people the app's privacy rules say must never leave it: anyone not
-- explicitly recorded as deceased, anyone hidden or a placeholder, and
-- anyone with no birth year to search by.
--
-- Requires the offline local-postgres harness (see supabase/README.md's
-- sibling note and tree_creation_rls.sql's header): brew-installed
-- postgresql@16, auth/storage schema stubs, roles anon/authenticated/
-- service_role (the last bypassrls), then migrations 0001…0067 applied
-- in filename sort order, THEN this file. Three real rows in auth.users
-- are required first — none of the policies under test join back to
-- auth.users, so any three distinct uuids work:
--
--   insert into auth.users (id, email) values
--     ('a1111111-1111-4111-8111-111111111111', 'editor@example.com'),
--     ('b2222222-2222-4222-8222-222222222222', 'viewer@example.com'),
--     ('c3333333-3333-4333-8333-333333333333', 'outsider@example.com');
--
-- One transaction, ending in ROLLBACK, same as tree_creation_rls.sql:
-- meant to be run repeatedly against a long-lived scratch database.

\set ON_ERROR_STOP off

begin;

-- ─── Seed, as the unrestricted migration role ──────────────────────────
--
-- Memberships are seeded directly rather than through the app's own
-- insert path — the same reason tree_creation_rls.sql's decoy tree is
-- seeded this way: doing it as `authenticated` trips the pre-existing
-- infinite-recursion quirk in memberships_insert (0030), which is
-- unrelated to what this file is testing.

-- The AFTER INSERT trigger (ensure_owner_membership, made SECURITY
-- DEFINER by 0066) bootstraps A's own owner membership here — inserting
-- it again below would collide with that row.
insert into trees (id, name, owner_id) values
  ('11111111-1111-4111-8111-111111111111', '__hints_tree__', 'a1111111-1111-4111-8111-111111111111');

insert into memberships (tree_id, user_id, role) values
  ('11111111-1111-4111-8111-111111111111', 'b2222222-2222-4222-8222-222222222222', 'viewer');
-- c3333333… is deliberately NOT a member of this tree.

-- birth_date is written through birth_date_raw, never directly — the
-- persons_sync_decoded_dates trigger (0053) overwrites birth_date from
-- decode_genealogy_date(birth_date_raw) on every insert, and a bare
-- 4-digit year decodes to itself. Using birth_date_raw here is what the
-- app's own writers do, not a test-only shortcut.
--
-- The person a hint is about: deceased, visible, a real birth year —
-- everything list_hint_scan_candidates requires.
insert into persons (id, tree_id, name, first_name, surname, alive, birth_date_raw, hidden, is_placeholder)
values ('00000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
        'Willem de Groot', 'Willem', 'de Groot', false, '1880', false, false);

-- Five more, one per exclusion the candidate function has to enforce.
insert into persons (id, tree_id, name, first_name, surname, alive, birth_date_raw, hidden, is_placeholder) values
  ('00000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   'Living Person', 'Living', 'Person', true,  '1990', false, false),   -- alive = true
  ('00000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   'Unknown Alive',  'Unknown', 'Alive', null,  '1950', false, false),  -- alive = null: fails closed
  ('00000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
   'Hidden Person',  'Hidden', 'Person', false, '1900', true,  false),  -- hidden
  ('00000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
   'N.N.',           '',       '',       false, '1900', false, true),  -- placeholder
  ('00000000-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111',
   'No Birth Year',  'No', 'BirthYear',   false, null,   false, false); -- no birth_date at all

insert into record_hints (id, tree_id, person_id, provider, external_id, url, summary, score, status)
values (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  '00000000-0000-4000-8000-000000000001',
  'openarch',
  'frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47',
  'https://www.openarchieven.nl/frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47',
  '{"matched_name":"Willem de Groot","birth_year":1880,"eventtype":"Birth"}'::jsonb,
  70,
  'new'
);

-- ─── As the owner (can_write_tree = true) ──────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"a1111111-1111-4111-8111-111111111111","role":"authenticated"}';

\echo ''
\echo '── gate 1: a member sees the hint on their own tree (expect 1) ──'
select count(*) as visible_hints from record_hints
where id = '22222222-2222-4222-8222-222222222222';

\echo ''
\echo '── gate 2: an editor/owner may decide it — the granted columns only (expect success) ──'
update record_hints
set status = 'accepted', decided_at = now(), decided_by = 'a1111111-1111-4111-8111-111111111111'
where id = '22222222-2222-4222-8222-222222222222';

select status, decided_by from record_hints where id = '22222222-2222-4222-8222-222222222222';

\echo ''
\echo '── gate 3: cannot rewrite the score — outside the column grant (expect ERROR) ──'
savepoint neg1;
update record_hints set score = 99 where id = '22222222-2222-4222-8222-222222222222';
rollback to savepoint neg1;

\echo ''
\echo '── gate 4: cannot rewrite the summary either (expect ERROR) ──'
savepoint neg2;
update record_hints set summary = '{}'::jsonb where id = '22222222-2222-4222-8222-222222222222';
rollback to savepoint neg2;

\echo ''
\echo '── gate 5: cannot attribute a decision to somebody else (expect ERROR — decided_by self-check) ──'
savepoint neg3;
update record_hints
set status = 'dismissed', decided_by = 'b2222222-2222-4222-8222-222222222222'
where id = '22222222-2222-4222-8222-222222222222';
rollback to savepoint neg3;

\echo ''
\echo '── gate 6: no insert policy at all — the cron writes as service_role (expect ERROR) ──'
savepoint neg4;
insert into record_hints (tree_id, person_id, provider, external_id, score)
values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001',
        'openarch', 'frl:some-other-record', 50);
rollback to savepoint neg4;

\echo ''
\echo '── gate 7: no delete policy — a dismissed row must survive as a tombstone (expect ERROR) ──'
savepoint neg5;
delete from record_hints where id = '22222222-2222-4222-8222-222222222222';
rollback to savepoint neg5;

\echo ''
\echo '── gate 8: record_hint_scans is off-limits to every member — no grant at all, not just no rows (expect ERROR) ──'
savepoint neg_scans;
select count(*) as visible_scan_rows from record_hint_scans;
rollback to savepoint neg_scans;

\echo ''
\echo '── gate 9: the candidate function is not offered to authenticated at all (expect ERROR) ──'
savepoint neg6;
select * from list_hint_scan_candidates('11111111-1111-4111-8111-111111111111', 150);
rollback to savepoint neg6;

-- ─── As the viewer (can_write_tree = false) ────────────────────────────

set local request.jwt.claims = '{"sub":"b2222222-2222-4222-8222-222222222222","role":"authenticated"}';

\echo ''
\echo '── gate 10: a viewer still sees the hint (expect 1) ──'
select count(*) as visible_hints from record_hints
where id = '22222222-2222-4222-8222-222222222222';

\echo ''
\echo '── gate 11: a viewer cannot decide it — can_write_tree is false, so the USING clause matches nothing (expect UPDATE 0, not an error: the column grant alone permits the statement) ──'
update record_hints set status = 'dismissed' where id = '22222222-2222-4222-8222-222222222222';
select status from record_hints where id = '22222222-2222-4222-8222-222222222222';

-- ─── As a non-member ────────────────────────────────────────────────────

set local request.jwt.claims = '{"sub":"c3333333-3333-4333-8333-333333333333","role":"authenticated"}';

\echo ''
\echo '── gate 12: a non-member sees nothing on this tree (expect 0) ──'
select count(*) as visible_hints from record_hints
where tree_id = '11111111-1111-4111-8111-111111111111';

reset role;

-- ─── As service_role: the candidate function's actual filtering ────────
--
-- service_role has bypassrls, but EXECUTE on a function is a separate
-- privilege from row-level security — this is what proves the grant in
-- 0067 actually reaches the role the cron runs as, and that the function
-- body itself excludes everyone it should.

set local role service_role;

\echo ''
\echo '── gate 13: service_role can call the function, and only Willem qualifies (expect exactly 1 row) ──'
select person_id, name, birth_year from list_hint_scan_candidates(
  '11111111-1111-4111-8111-111111111111', 150
);

reset role;

-- Nothing above may survive the file.
rollback;

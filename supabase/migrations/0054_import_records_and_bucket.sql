-- The GEDCOM import's archive: a table for what we could not map, a
-- bucket for the original bytes, and two repairs to import_jobs.
--
-- "Never silently drop data" needs somewhere for the data to go. There are
-- two places, and they are deliberately different:
--
--   storage bucket `import-files` — the uploaded file, byte for byte,
--     written before seeding starts. This is the authority. Every question
--     of the form "but what did the file actually say" is answered here,
--     and the import can be re-run from it.
--
--   table `import_records` — the parsed leftovers: the subtrees of each
--     record we chose not to map, plus the xref↔source_id map that ties an
--     imported row back to its record in that file. This is what makes an
--     export able to put a vendor's `_UID` back where it found it.
--
-- Both are service-role only. Neither is reachable from a browser.

begin;

-- ─── import_records ───────────────────────────────────────────────────

create table if not exists import_records (
  id           bigint generated always as identity primary key,
  tree_id      uuid not null references trees(id) on delete cascade,
  job_id       uuid not null references import_jobs(id) on delete cascade,
  record_type  text not null check (char_length(record_type) <= 10),
  xref         text check (char_length(xref) <= 64),
  entity_table text check (entity_table in ('persons','relations','sources','life_events')),
  -- No FK on purpose. This is an archive: it has to outlive a person being
  -- deleted, or the record of what the file said about them disappears
  -- along with the row somebody deleted by mistake.
  entity_id    uuid,
  -- Unmapped leftovers only, re-serialized with levels rebased. Null means
  -- "fully mapped, nothing left over" — the bucket file is the complete
  -- archive, so duplicating mapped data here would be dead weight.
  raw          text check (char_length(raw) <= 200000),
  created_at   timestamptz not null default now()
);

create index if not exists import_records_job_idx on import_records (job_id);
create index if not exists import_records_entity_idx
  on import_records (tree_id, entity_table, entity_id);

-- Deny by default, exactly as change_log does (0047:112-125). RLS on with
-- ZERO policies, plus an explicit revoke of Supabase's default grants.
--
-- The revoke is not redundant with "no policies": a permissive policy
-- added by mistake in a future migration would open the table
-- immediately, and a `for all` policy would silently grant SELECT too.
-- With the grants gone, such a mistake is inert.
alter table import_records enable row level security;
revoke all on import_records from authenticated, anon;

-- ─── import_jobs repairs ──────────────────────────────────────────────

-- 0001:218 declares `created_by uuid not null references auth.users(id)
-- on delete set null`. Those two clauses contradict each other: deleting
-- any user who has ever run an import makes the FK try to write null into
-- a NOT NULL column, and the delete fails. Nobody has hit it because the
-- table was never written to. It is about to be.
alter table import_jobs alter column created_by drop not null;

-- 0029:39-43 recreated import_jobs_write as `for all` for owner, admin AND
-- editor. An import report is a record of what happened during an import;
-- an editor being able to insert, rewrite or delete one means the report
-- cannot be trusted as evidence of anything.
--
-- Nothing writes this table through a caller's RLS client — the import
-- action uses the service role, which bypasses RLS entirely — so dropping
-- the policy costs no functionality. Member read survives through the
-- separate import_jobs_select policy (0001:300).
drop policy if exists import_jobs_write on import_jobs;

-- ─── import-files bucket ──────────────────────────────────────────────
--
-- 15 MB matches the upload cap the import action enforces.
--
-- allowed_mime_types is null on purpose: browsers send whatever they feel
-- like for a .ged or .hzb (application/octet-stream, text/plain,
-- application/x-gedcom, or nothing), and a mime allowlist here would
-- reject perfectly good uploads for a check that proves nothing — the
-- server sniffs the file's structure before parsing it, which is the check
-- that actually matters.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('import-files', 'import-files', false, 15728640, null)
on conflict (id) do nothing;

-- ZERO storage policies, and that is the whole design.
--
-- Every access to this bucket is service-role, which bypasses RLS. No
-- caller-RLS client ever touches it: the import action uploads with the
-- service client and the janitor removes with the service client.
--
-- The 0049:286-292 trap — where a missing SELECT policy makes
-- storage.remove() match zero rows and silently succeed, orphaning objects
-- forever — only bites caller-RLS clients. It cannot apply here.
--
-- If a future feature ever needs a browser to upload straight into this
-- bucket (the pre-planned fallback if Vercel's request-body cap turns out
-- to be lower than our 15 MB), it should use a signed upload URL rather
-- than a policy: the signature is scoped to one path and one upload,
-- where a policy would open the whole bucket to every member.

commit;

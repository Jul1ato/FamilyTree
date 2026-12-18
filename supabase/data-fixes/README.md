# data-fixes

One-off, hand-reviewed SQL fixes for a production family-tree database —
almost always merging a pair of duplicate `persons` rows into one. This is
**not** the migrations pipeline (see "Why not a migration?" below).

Real fix scripts for a living tree stay **outside git**. Copy
`merge-person-template.sql` to a dated file on your machine, fill it in,
and run it against the linked database. Do not commit those files.

## Workflow

1. **Evidence query (read-only).** Before writing anything, run a
   read-only query against the two (or more) person ids to see both
   person rows, every relation touching either of them, and attachment
   counts (`life_events`, `person_photos`, `medical_conditions`,
   `occupations`, `person_sources`, `record_hints`).

2. **A person who knows the family confirms** it is really the same
   person. Do not merge on name-and-date match alone.

3. **Fill the template.** Copy `merge-person-template.sql` to a dated
   local file and replace every `<PLACEHOLDER>` from the evidence query.
   Never guess counts.

4. **Run it.**
   ```
   supabase db query --linked -f /path/to/your-local-fix.sql
   ```
   Assertions inside the transaction abort the whole thing if reality
   does not match.

5. **Verify** with a matching `*-verify.sql` kept next to that local
   file, not in this repo.

## Why not a migration?

Migrations (`supabase/migrations/*.sql`) are schema changes: they run
once, in order, against every environment. A person-merge is a one-time
**data** correction against **one specific tree** — the ids do not exist
in a fresh database, it should never re-run, and it does not belong in
the ledger that `migration repair --status applied` tracks.

## The claims-trick requirement (History visibility)

`log_genealogy_change()` (migration 0047) reads `auth.uid()`. A bare
service-role write has no `auth.uid()`, so the trigger skips logging.
Set this at the top of every merge script, using the operator's
`auth.users` id:

```sql
select set_config('request.jwt.claims',
  '{"sub":"<OWNER_AUTH_UID>","role":"authenticated"}', true);
```

## Rollback: the Trash page

A merge never hard-deletes without a trace. Before `delete from persons`,
a `deletion_audit` row is inserted per deleted person — the same shape
as in-app delete — so the person shows up in Trash and can be restored
by any editor.

# @familytree/importer

Two command-line tools that move data from a Haza-Data `.hzb` backup into
a Supabase tree. Both use the service-role key and bypass RLS, so they
only ever run from a trusted machine — never from the browser.

| script | what it does |
| --- | --- |
| `import` | seeds (or re-seeds) a whole tree from a `.hzb` |
| `enrich` | backfills an **existing** tree from the same `.hzb`, additively |

Credentials come from `.env.local` at the repo root:
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and for `import` also
`IMPORT_OWNER_EMAIL`.

---

## `import` — seed a tree

```
pnpm --filter @familytree/importer import -- \
  --file "path/to/backup.hzb" \
  --tree "De Groot family" \
  --owner you@example.com
```

Idempotent: every table is upserted on `(tree_id, source_id)`, so a
re-run updates in place rather than duplicating. `--file` defaults to
`HZB_SAMPLE_PATH`.

Note that this **overwrites** rows that have since been edited in the
app — the source file wins. Use `enrich` on a tree people are already
working in.

---

## `enrich` — backfill an existing tree

The tree in production was imported by an earlier parser that dropped or
mislabeled a lot of what the `.hzb` actually contains: relationship
types, relationship end dates and places, manner-of-death events,
stillbirths, baptism and marriage witnesses, church weddings (filed as
banns), and free-text memos stored as unresolved `offset:length`
pointers. Re-importing would undo months of edits, so `enrich` walks the
same file and proposes **additive** changes only.

```
# dry run — prints the full report, writes nothing
pnpm --filter @familytree/importer enrich -- \
  --file "path/to/backup.hzb" --tree-id <uuid>

# apply
pnpm --filter @familytree/importer enrich -- \
  --file "path/to/backup.hzb" --tree-id <uuid> --apply
```

| flag | meaning |
| --- | --- |
| `--apply` | actually write. Without it, nothing is written. |
| `--fix-misended` | also clear `is_ended` on relations the old importer wrongly ended |
| `--limit N` | cap the number of writes per category (cautious first run) |

### What it will and won't touch

**Fills** (only when the DB slot is null / `''` / `false`):

- `is_ended` + `end_date_raw`, from `RELATIE.PERIODETOT`, a scheiding
  event (SOORT 29) or a relatie-einde event (SOORT 30)
- `end_place_id` / `end_place_text`, from the divorce event's place —
  creating the `places` row when the name is new
- `relationship_type` and `relationship_type_raw`

**Inserts**: life events present in the source but absent from the tree,
matched on `(tree_id, source_id)`. Applied as an upsert on that key, so a
half-finished run is safe to resume.

**Corrections** — the only category that changes an existing value, and
every one of them is printed individually in the dry run:

- SOORT 27 rows retyped `marriage_banns` → `church_wedding`
- SOORT 31 rows retyped `other` → `marriage_witness`
- `life_events.info` values that are still raw memo pointers, replaced
  with the resolved text

Any *other* kind mismatch is reported but never applied — it probably
means somebody chose that kind by hand in the app.

**Reported, never auto-fixed:**

- Relations the old rule (`RELATIE=12` or `HUWELIJK='R'`, meaning "LAT
  relationship" and "informal relationship" — not "over") marked as
  ended. `--fix-misended` clears them, and even then only when the
  relation carries no end date at all, because that date could have been
  typed by a human.
- Persons whose stored death date is really a burial date
  (`PERSOON.OVERLIJDEN='B'`, 251 of them in the real backup). Moving the
  date automatically would invent a death date that isn't in the source.

Re-running proposes zero changes. That is the check that it finished.

---

## Applying the migrations first

`enrich` writes columns that migrations 0043–0046 add, so those have to
land before it runs. This project does **not** use `supabase db push`
(the remote ledger and the local folder have diverged historically).
Apply each file explicitly and then repair the ledger:

```
supabase db query --linked -f supabase/migrations/0043_partner_relationship_type_enum.sql
supabase db query --linked -f supabase/migrations/0044_relation_type_and_end_place.sql
supabase db query --linked -f supabase/migrations/0045_person_events_include_relation_events.sql
supabase db query --linked -f supabase/migrations/0046_event_kind_additions.sql

supabase migration repair --status applied 0043 0044 0045 0046
```

Safe to run before the web app is deployed: the payload RPC only grows
extra tuple slots, `get_person_events` only grows extra keys, and an old
client renders an unknown event kind with the generic label. Recommended
order for a production change:

1. apply 0043–0046
2. `enrich … ` (dry run) — save the report
3. `enrich … --apply`
4. review the mis-ended section, then `enrich … --apply --fix-misended`
5. deploy the web app

---

## Testing offline

There is no Docker here, so `supabase start` can't run. The migrations
and RPCs are exercised against a scratch Homebrew `postgresql@16`
cluster with hand-rolled `auth` / `storage` stubs; the parser side is
covered by `pnpm --filter @familytree/hzb-parser test`, whose real-file
suite is skipped unless `HZB_SAMPLE_PATH` points at a backup.

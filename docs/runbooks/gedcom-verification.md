# GEDCOM import/export — verification runbook

Everything an automated test cannot prove. Run the relevant section before
shipping a change to `packages/gedcom`, the import action, or the export
route; run all of it before declaring the feature done.

The automated layers (L1–L3, and the L4 oracle) run in CI on every push:

```
cd packages/gedcom && npm test        # 201 tests
cd apps/web && npx vitest run tests/security tests/import tests/export
```

CI also checks two things that are invisible locally:

- **`dist/` is not stale.** Both parser packages ship a committed `dist/`
  because the web app imports them through a `file:` dependency and Vercel
  does not build them. The package tests run from `src` via tsx, so a stale
  `dist` passes everything locally and ships old behaviour to production.
  The parser job rebuilds and then runs `git diff --exit-code -- dist`.
- **No real `.ged` is committed.** A family's GEDCOM is the same personal
  data as a `.hzb`. `.gitignore` refuses them with an exception for
  `packages/gedcom/test/fixtures/`; the data-files job is the backstop for
  a `git add -f`.

What follows is L4(b), L5 and L6 — the parts that need a real database, a
real browser, or a real genealogy program.

---

## Deploy gates

These are ordering constraints, not suggestions. Each one fails silently
if ignored.

| Migration | Must be on production before | Why |
|---|---|---|
| `0053_decode_genealogy_date` | the first GEDCOM import | The seeder writes only `*_raw`; the DB triggers derive the decoded columns. Without 0053, every GEDCOM date decodes to null and the tree imports with blank dates everywhere. |
| `0054_import_records_and_bucket` | the import action deploys | The action writes `import_records` and uploads to the `import-files` bucket. Neither exists before 0054. |
| `0055_auth_event_tree_export` | the export route deploys | `recordAuthEvent` swallows insert errors by design. Without the enum value, exports succeed with **no audit trail and no error anywhere**. |

Apply with the repo's usual path (see the migration-apply note):

```bash
supabase db query --linked -f supabase/migrations/0053_decode_genealogy_date.sql
supabase migration repair --status applied 0053
```

---

## L4(b) — read our export in real genealogy software

A library proving the file parses is not the same as a program proving it
*reads correctly*. Do this with a real tree, not a fixture.

1. Export a tree from **Settings → Export**.
2. Import the `.ged` into **Gramps** (`Family Trees → Import`) and into
   **webtrees** (`Control panel → Family trees → Import`).
3. Pick a branch you know by heart — the van Rozen line is the usual
   choice — and check person by person:
   - names, including the tussenvoegsel (`van der Berg`, not `Berg`)
   - birth/death dates, *including the qualifiers*: an `ABT 1750` that
     arrives as `1750` is a silent loss
   - marriages, and that a divorce appears **once**, not twice
   - children attached to the right parents, in the right families
   - a person with three parents still has three
4. Note anything Gramps reports as a warning. Most are cosmetic; a
   "record not found" is not.

## L5 — database level

Run against a scratch database, never production.

```bash
# No Docker here — use the brew postgresql@16 scratch cluster.
export PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH
psql "$SCRATCH_DB" -f supabase/tests/decode_genealogy_date_regression.sql
```

Expected: **zero rows** from the legacy-compatibility block, **zero rows**
from the decoding-failures block, and 44 fixtures reported.

Run it **before and after** applying 0053. Before, the legacy block should
pass against `decode_haza_date` alone — that proves the fixtures are right
rather than merely agreeing with the new code.

Against a restored production snapshot the fourth block matters most: it
compares every real `*_raw` value in the database under both decoders and
must return zero rows. That is the claim "no existing row changes value".

Also confirm, as `authenticated`:

```sql
select count(*) from import_records;              -- permission denied
insert into import_jobs (...) values (...);       -- RLS violation
select count(*) from import_jobs;                 -- 1 for a member, 0 for a stranger
```

## L6 — real-data acceptance

Do not declare this feature done without it.

### Round trip against the real tree

1. Export the production tree from **Settings → Export**.
2. Import the `.ged` back as a **new scratch tree** via the import page.
3. Diff:
   ```bash
   cd apps/importer
   npm run roundtrip-diff -- --a <originalTreeId> --b <scratchTreeId>
   ```
   People, relations, events and places are compared by content, not by id
   — uuids differ between the two trees, so matching on them would report
   everything as different. A person's key is name, gender and *decoded*
   dates: the raw form legitimately changes shape (a Haza packed integer
   becomes `12 JAN 1890`), but the date it means must not.

   Expect `OK` on all four sections. The tool exits non-zero on any
   difference and prints up to 40 examples per section (`--verbose` for
   all of them).

   Differences it will NOT report, because they are deliberate: medical
   conditions and documents, photos and avatars, and the `hidden` flag.
4. Delete the scratch tree.

A useful smaller version of the same check, before touching production:
export any tree, re-import it, and run the diff. It exercises the whole
path — RLS reads, the serializer, the sniff, the seeder, the triggers —
in about a minute.

### Preview-deploy checks

These cannot be done locally — they are about the platform, not the code.

- **Upload size.** The medical-docs code comments claim a ~4.5 MB platform
  body cap; the import action's 15 MB cap has never been proven on Vercel
  (the real 13k-person tree went in through the CLI importer). Upload a
  file over 4.5 MB on a preview deploy. If it fails, the fallback is
  pre-planned: browser uploads straight to the `import-files` bucket via
  `createSignedUploadUrl`, and the action receives a storage path instead
  of a `File`. The bucket ships in 0054 either way.
- **Seed timing.** Measure wall-clock for a large import and tune
  `TOTAL_ROW_CAP` in `app/trees/import/actions.ts`. The cap is an estimate
  until this is measured. Vercel Pro allows `maxDuration` up to 300 if the
  ceiling needs to move.
- **gzip survival.** The export sets `Content-Encoding: gzip`. Vercel has
  been known to strip or double-encode it. Check the response headers on a
  preview deploy, then download twice and confirm the two files are
  byte-identical.

---

## Known limits, stated on purpose

- **ANSEL is the highest-defect-risk component.** The table is
  hand-rolled from ANSI Z39.47 plus GEDCOM 5.5.1's documented additions.
  Byte-level goldens cover the common diacritics; do not advertise ANSEL
  support to users until a real ANSEL file has been round-tripped.
- **A hard platform kill leaves a corpse.** If the serverless function is
  killed outright (not by our own deadline), the tree and its `running`
  import job survive until the next import attempt sweeps them
  (`sweepStaleImports`, 15-minute threshold). There is no cron for this.
- **Import forensics die with the tree.** A failed import rolls back by
  deleting the tree, and `import_jobs` cascades with it. The error is in
  the pino log, not in the database.
- **Substructure leftovers are archived but not re-emitted.** Record-level
  unmapped tags come back on export; unmapped children of a *mapped*
  structure stay in the archive only.
- **The torture corpus is synthetic.** `packages/gedcom/test/fixtures/torture/`
  is generated by us, so it tests the hazards we thought of. Heiner
  Eichmann's public TGC55 suite is a good additional manual check.

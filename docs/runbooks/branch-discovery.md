# Branch discovery pilot: implementation and release gates

Implemented on 2026-09-09. This extends the existing Records subsystem. The production release uses migrations 202609090007–009 because 202609090004 was already occupied by the collaboration UUID fix. All three additive migrations were applied to the linked shared staging/production database before application deployment. Public metadata collection activation, expert adjudication and competitor evaluation remain outstanding.

## Delivered behavior

- Tree dashboard and Records show an opt-in discovery panel to editors and above; only owners/admins can change automatic discovery. Existing provider and background settings remain effective. No AI action directly approves a tree change.
- Nineteenth-century birth, marriage and death records can form one proposal. Raw mentions remain separate evidence; exact names plus matching full birth dates or matching relative-role/name context generate conservative candidate groups. Complete-link grouping avoids merging through an ambiguous intermediate record. Conflicting years stay separate. Reviewers can split or explicitly combine groups; self-related participants cannot merge.
- The bounded preview contains the possible anchor, up to two parent generations, spouses and siblings, at most 20 identities. Source version, alternatives, conflicting fields, and relationship claim references remain attached. There is no promoted `supported` tier or user-facing probability.
- The reviewer selects identity assignments, source-specific fields, explicit overwrites, relationships and events. Grouped mentions require confirmation. Unresolved relationships are never preselected. Selections autosave serially with optimistic versions. Changing identity assignments clears dependent selections.
- Server compilation uses values from persisted proposals, not browser facts. A single database transaction applies all selected sources, people, relationships, events, citations and a journal. The existing single-source `records_commit` remains the adapter. Repeated mentions resolve to the same new person across sources. Relationship-to-source links preserve their evidence claims.
- Undo checks exact after-images and later foreign-key dependencies. A clear undo reverses the whole change set. On conflicts, preview reports retained entity categories and reversible row count; the user may explicitly choose a conservative partial reversal. It preserves entire affected entity categories and propagates dependencies/citations. This is intentionally more conservative than field-by-field conflict resolution. Research evidence and history survive both paths.
- Pilot approval and undo use short table locks to prevent ordinary editors inserting new dependencies during validation. This trades write throughput for safety; benchmark and replace with a common writer-lock protocol before high-concurrency rollout.
- One initial automatic investigation, then at most two further runs in a rolling seven-day window, including watches; at most three pending proposals (in-flight automatic jobs also reserve capacity). Standard/deep limits remain $0.50/$3. Monthly automatic reservations stop at $5/tree, alongside existing daily/global ceilings. Reservations count potential billed cost, not guaranteed invoice totals. Disabling discovery cancels its queued/running jobs.
- Watches rotate saved queries and continuation pages within six search requests, then continue new leads through existing hydration and assessment. Partial coverage and failed queries remain explicit. New proposals surface in the dashboard/Records inbox; this implementation does not send discovery email or push notifications.
- Public metadata indexing is optional. Live search remains the base. The local index supplements simple first-page name/date/place queries, or provides an explicitly partial fallback during a live outage. Advanced provider filters continue using live search.
- The harvester defaults to a dry run, processes one bounded OAI-PMH page, and atomically checkpoints rows and continuation. Fixed `until`, overlapping date windows, tombstones, CAS, and source-change invalidation cover incremental refresh. Linked images are never downloaded by the harvester.

## Migrations and activation

Apply in order to an isolated staging database after the existing Records migrations:

1. `202609090007_branch_discovery.sql`: proposals, evidence fingerprints, journal, relationship citations, authenticated commit/defer/undo, private builder functions.
2. `202609090008_automatic_discovery.sql`: explicit opt-in, scheduling and spending policy. Saved watches now share this policy and require tree discovery opt-in.
3. `202609090009_archive_index.sql`: selected public collections, metadata records, search, ingestion CAS and superseded-evidence marking.

Apply all three before deploying this application version, even with flags disabled: the research evidence reader now selects the `superseded` column. Confirm direct hosted grants as well as PUBLIC grants; workers cannot bypass automatic accounting via `research_reserve_base`.

Deploy with `RECORDS_BRANCH_DISCOVERY_ENABLED=false` and `RECORDS_PUBLIC_INDEX_ENABLED=false`. Validate the existing Records flow, then enable the branch flag on staging with `RECORDS_RESEARCH_ENABLED=true` and working QStash/Redis/recovery configuration from the Records runbook. The ten-minute recovery workflow discovers due work and prepares finished investigations. Turning on tree discovery queues the initial selection for that sweep; the UI does not promise an instant archive response.

Rollback: disable the feature flags to stop new branch work; turn off per-tree discovery to cancel existing automatic jobs. Keep additive schema, stored proposals, evidence and journals. Do not remove journal tables while approved changes might need reversal.

## Index activation

The verified feed documentation is [Open Archives OAI-PMH](https://www.openarchieven.nl/api/docs/oai-pmh/). CC0 applies to its provided metadata; exclusions and third-party image rights still apply. A sample live XML response was inspected to verify namespaces, participant attributes and OAI identifiers. No bulk ingestion was performed.

Populate `archive_index_collections` only after collecting real pilot coverage gaps. Record an actual set specification/archive code, verified rights URL/date, estimated size, number of unresolved cases, and availability of participant/relationship fields. No collection is seeded. The CLI chooses most unresolved cases, then smallest estimated size, then ID. A collection with zero observed gaps is not selected.

With appropriately scoped server credentials in the shell, run:

```sh
python3 apps/web/scripts/index-openarch.py          # inspect one page, no writes
python3 apps/web/scripts/index-openarch.py --apply  # commit one page + continuation
```

Keep one collection enabled initially. Rerun under an operator-controlled schedule only after inspecting record/byte counts and provider behavior. A rejected/expired resumption token fails rather than advancing the watermark; clear that collection's cursor/run boundary only after reviewing the failed harvest, then restart from the last completed watermark. The script requires functioning Python Expat; on this machine `/usr/bin/python3` passed the XML tests whereas the installed Homebrew Python's Expat linkage failed.

Enable `RECORDS_PUBLIC_INDEX_ENABLED` only after ingestion, deletion and attribution checks. Public source changes mark private evidence as superseded and pending reviews stale. The original reading remains preserved; refresh the source before using it in a new conclusion. Accepted tree facts are not silently retracted.

## Verification

Final local verification: 190 Records unit/component tests across 23 files; all three PostgreSQL SQL suites and both four-caller approval concurrency checks; five XML/index parser tests; TypeScript and targeted lint; and a production build in an isolated copy with dummy public Supabase settings all passed. No production credentials were needed for those checks.

```sh
cd apps/web
npx vitest run lib/records
npx tsc --noEmit --pretty false
npx eslint lib/records/branches components/records/BranchDiscovery.tsx components/records/BranchMap.tsx 'app/api/trees/[treeId]/records/branches' 'app/api/trees/[treeId]/records/discovery'
```

From the repository root:

```sh
python3 apps/web/scripts/test-records-db.py
/usr/bin/python3 apps/web/scripts/test-openarch-index.py
```

The PostgreSQL harness creates a disposable local cluster with minimal Supabase stand-ins. It tests permissions, shared identities across sources, citation rollback, retry idempotency, undo conflicts and partial reversal, opt-in, weekly/monthly limits, cancellation, index search, deletion and ingestion CAS. It does not replace hosted Supabase staging checks.

The actual React components were exercised in a temporary Vite fixture with synthetic records and stubbed network responses: identity selection, serial saving, approval, undo preview/confirmation, source expansion, accessible graph links and a narrow viewport. A fieldset overflow found during that check was fixed; document width then matched viewport width. This is UI verification, not a live archive or authenticated end-to-end result.

## Independent acceptance work still required

Retain the existing [expert evaluation gates](../research/records/evaluation.md) and [product study](../plans/records-research-workspace.md). Recruit two Dutch genealogy reviewers and build the 500-decision/100-question pilot; synthetic tests and acceptance clicks are not genealogy labels.

`evaluate-branches.py` summarizes independently adjudicated JSONL task outcomes by product and split, including failures, whole-branch correctness, wrong people, unsupported relationships, review time and all-attempt costs. It rejects synthetic/unadjudicated data and family leakage. It is descriptive tooling; it explicitly does not establish superiority or replace clustered statistical analysis.

Before public launch: evaluate namesakes and missing correct candidates, broaden date/name/place handling using failures, measure retrieval coverage and cost per useful branch, verify actual queue recovery and hosted RLS, run the preregistered competitor comparison, and establish the existing precision/completion gates. The 30% time improvement is a target, not a result.

Known pilot boundaries: civil records only; grouping uses conservative deterministic features plus the existing AI researcher, not a globally optimized identity solver; scans without a reliable nineteenth-century record date are outside automatic branch grouping; original passages/images still need human interpretation; no collection has been chosen from real pilot data; no superiority claim is enabled. Approved investigations retain their branch history; automatic preparation does not recreate an approved proposal from the same investigation. A reviewer can explicitly prepare a subsequent proposal after refreshing evidence and tree candidates.

# Photo library and anniversary album refinement

The Photos library now includes personal photographs and shared album photographs
once each. Search matches every tagged person; it does not duplicate a photograph
per tag. An album's subjects are separate from the people photographed. The
anniversary belongs on the grandparents' profiles, while the children's tags
remain searchable in the library and visible in the photo viewer.

The album page uses larger, uncropped previews, quieter captions and a collapsible
context/source section. All photos, Albums and 3D portraits share navigation.
The personal gallery viewer retains the album link and named people.

## Read, cache and freshness contract

A single RLS projection searches, counts and paginates photographs (48 per page)
under one statement snapshot. It expands only the selected page's tags. Existing
album reads remain bounded to 24 albums / 100 photos. Both grids request authorized
512-pixel previews, lazy-load off-screen photos and fetch larger views on demand.
Originals remain a separate explicit action. Every thumbnail request checks the
current row and access revision before looking up scoped encoded bytes.

The Photos server read bootstraps the existing user/tree/access-scoped query store
with its original timestamp; hydration does not repeat that successful read.
Album and photo query keys remain distinct within the `photos` resource. Photo,
person and relationship mutations invalidate it through the existing provider.
Focus, reconnect and an explicit Refresh action request fresh data. Failed refresh
keeps successful content; denied access clears the scope. No live cross-device
claim or extra polling loop is introduced. Filters and viewer selection use scoped
session state; the existing scroll pane handles history restoration. No editing
or relationship mutation is based on these browsing payloads.

## Verification

Local SQL tests cover RLS, MFA, pagination, literal search, count equivalence,
multiple tags without duplicates, subject/participant separation, and hidden
people for owners and ordinary members. UI tests cover viewer links and source
context. Thumbnail route tests ensure hidden/denied rows cannot consult cached
bytes. Typecheck, full unit suite and production build pass; lint has only the
existing native-image advisories (images use explicitly authorized previews).

Desktop/mobile browser smoke checks passed against matched production builds on
isolated loopback PostgreSQL/PostgREST/storage fixtures. No repeated
measurements or fixture writes target hosted services. Initial smoke revealed
that the journey readiness checked image decoding without its parent button's
hydration; the runner now checks both, identically for before and after. The
failed smoke is retained. This is a stricter readiness check, not a lower budget.

The complete benchmark remains unverified. A local comparison was stopped after
another existing benchmark began consuming the host; its 30 visits are retained
as incomplete, contended evidence, not accepted timing samples. GitHub rejected
both isolated CI jobs before any steps ran because of an account payment/spending
limit issue. Julian explicitly instructed us to skip this blocked benchmark.
No billing setting, spending limit or existing local benchmark was changed.

The local SQL projection's 30 nested EXPLAIN ANALYZE samples measured 10.607 ms
median / 12.392 ms p95 over the 13,307-person synthetic fixture with 71 photos.
This is SQL execution, not end-to-end page latency. Desktop/mobile p95 browser
budgets, the warm-tree comparison and complete expired-state correctness remain
pending; no claim that every fast-page budget passed is made.

[Preserved synthetic raw evidence](performance/photo-library-refresh/) includes
the original smoke failure, corrected smoke, incomplete contended comparison and
all SQL plans. The stricter hydration readiness and CI harness are committed for
rerunning when an isolated runner is available. Release and live verification
are recorded below.

## Staging and data verification

The additive `202609230002` migration and asserted anniversary-subject correction
were applied and the migration ledger repaired. Ordinary-member reads verified
all seven anniversary photos occur once in the 16-photo library; only the two
album subjects receive profile cards, and all seven correction explanations are
available through History. The 19 per-photo identifications are unchanged.

Authenticated staging checks verified the real photographs decode, the two-column
album layout and mobile fullscreen viewer, and searching Julian returns his five
anniversary photographs. A browser-found Clear-search draft mismatch received a
focused regression test and correction. The final focused suite passes 12 tests;
TypeScript and lint pass (native-image advisories only). Full application tests
before that small search-state correction passed 2,267 tests with 8 skipped.

The 60-minute pre/post release health gates were not completed for this expedited
release. The partial read-only observation is diagnostic, not a passing health
window. Benchmark and health limitations remain open and are not represented as
full compliance with the release measurement contract.

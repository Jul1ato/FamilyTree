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

Matched desktop/mobile production-build comparison and browser correctness are
running on isolated loopback PostgreSQL/PostgREST/storage fixtures. No repeated
measurements or fixture writes target hosted services. Initial smoke revealed
that the journey readiness checked image decoding without its parent button's
hydration; the runner now checks both, identically for before and after. The
failed smoke is retained. This is a stricter readiness check, not a lower budget.

Timing results, raw evidence, release health and remaining budget misses will be
recorded before completion. No speed claim is inferred from unit tests or SQL.

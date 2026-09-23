# Standard for new and changed pages

Read this before implementing a page, including detail pages, research tools and
list views. It applies to AI agents and human contributors. Preserve the speed,
authorization and mutation correctness established by the instant-navigation
work. The [performance runbook](performance.md) defines the measurement and
release procedure; the [results report](../reports/performance-results.md)
records evidence and remaining misses. Targets below are requirements to measure
against, not a claim that every existing page already meets them.

## Plan the read and write paths first

Before coding, identify the primary visible content, its smallest authorized
read, list bounds, optional work, cache key and every mutation that can change it.
Include dependencies outside the page: person or relationship edits, source links,
visibility, membership and permission changes. Decide how each dependency
invalidates the page and how editing obtains current server state. Do not add a
new global store or full-tree read simply because it is convenient.

## Make primary content usable promptly

- Use a bounded, purpose-built projection or paginated endpoint. Person pages
  need the person and direct relatives first; lists need only fields displayed
  in cards. Do not fetch the full genealogy graph for a picker, count or detail
  page. Keep filters/search in the database and avoid one request per row.
- Start independent essential reads together after authorization. Combine reads
  with the same scope where useful. Avoid server HTML followed by a duplicate
  client read or a chain of effects that delays primary content.
- For server-rendered data, seed the existing client query store with the
  original read timestamp and matching user/tree/resource/parameters. Never
  replace newer client data with an older bootstrap or reset its age on mount.
  Handle server-read failures with an explicit recoverable state.
- Render useful authorized content before optional AI, history, charts, medical
  details, original documents or exports. Keep heavy CPU work off the interaction
  path; generate PDFs in the existing worker flow on demand.
- Use authorized, sized image previews with stable dimensions. Fetch original
  documents on demand and lazy-load off-screen media. Do not preload every
  route, full-size image or detail payload merely to improve one warm sample.
- Show feedback immediately on interaction. During a permitted background
  refresh keep loaded content visible; show refreshing/error/retry state without
  replacing the whole page with a skeleton. Initial failures must not spin forever.

## Cache browsing data without losing freshness

Reuse `useSessionQuery`, `useQueryScope`, `invalidateQueries` and the store in
`apps/web/lib/query/`. Keys include user, tree, access scope, resource and
normalized query parameters. The current policy is 30-second reuse, five-minute
inactive expiry and a 100-entry/10 MiB limit. Share pending requests, cancel
unneeded work and ignore superseded responses. Extend this infrastructure when
necessary instead of creating an unbounded component-level cache.

**The 30-second reuse window is not polling and does not guarantee that an open
page becomes current within 30 seconds.** Same-browser tab invalidation is not
cross-device synchronization. Each new page must document its freshness triggers
and expose a way to refresh where background changes matter. For continuously
open collaborative views, implement and test an appropriate revision check on
focus/reconnect or a scoped subscription; do not claim live updates merely
because caching is enabled. Avoid creating a separate polling loop per component.

For every successful mutation:

1. Reflect the canonical saved result in the affected view, or invalidate and
   refresh it promptly. Do not let the normal 30-second reuse delay an own edit.
2. Invalidate affected lists, details, counts, graph/Insights and related resources,
   including same-browser tabs through existing metadata-only notifications.
3. Preserve drafts while refreshing. Prevent an older in-flight response from
   overwriting a newer save. Failed saves must not be represented as persisted.

Before enabling editing that depends on graph relationships, load the full
current editing context, as the person page does. Approval/apply actions must
validate current server state; browsing cache data is not an authority to write.
Preserve expected revisions/hashes, authorization and explicit PT409 conflict
handling. Show a conflict for review/retry instead of silently overwriting a
concurrent edit. Never change conflicts back to SQLSTATE 40001 or weaken checks
to make a request appear faster.

Authorization remains server-enforced on every protected read/write. Clear
inaccessible data on authorization failure, sign-out or account/access changes;
late requests or storage writes must not repopulate it. Do not share medical,
hidden-inclusive, graph payloads or actionable approval plans through the generic
browsing cache. Graphs use the separate authorized persistent cache. Never put
private family payloads into a public cache or broadcast them across tabs.

Optional browser storage must never prevent a server read. Follow
`apps/web/lib/tree/cache.ts`: handle blocked/failed IndexedDB opens, bound the
optional open wait (currently 250 ms), recover when it becomes available and close
connections on version changes. Test upgrades with old tabs and another pending
upgrade; the latter may never emit `onblocked`. Do not solve hangs by increasing
timeouts or asking users to close old tabs.

## Preserve navigation and browser state

Reuse scoped `useSessionViewState` and `SessionScrollPane` for drafts, filters,
pagination, selection and nested scroll. Back/forward must restore useful content
and position without losing unsaved input. Keep the tree viewport when returning
from details. Preserve the scroll pane's stable keyed fragment: it protects
streamed React hydration and is covered by a real-browser regression.

For same-path query-only changes, follow `SourceQueryLink` and `SourcesLoader`
when appropriate: keep URL/history and query state synchronized without an
unnecessary server-component navigation. Different routes still use normal Next
navigation. Check deep links, reloads, keyboard use and back/forward; speed must
not depend on having visited the page in one particular order.

## Budgets and evidence

Use these p95 targets with the profiles and readiness definitions in the
[measurement contract](performance.md#browser-measurements):

| Milestone | Target |
| --- | ---: |
| Visible interaction feedback | 100 ms |
| Warm page usable, including revisits within the reuse window | 300 ms |
| Cold desktop page usable | 1,500 ms |
| Cold throttled-mobile page usable | 2,500 ms |
| Ordinary interaction duration | 200 ms |

Usable means actual required data and controls, hydrated interactions, visible
decoded images and a paint. A heading, skeleton, network-idle event or fast API
response is not sufficient. Record feedback, usability, background refresh and
optional work separately. SQL duration is not end-to-end request latency.

For a new page, add a representative journey covering entry, a main action,
detail/return and history as applicable. For changed pages, compare before and
after on the same host/browser/fixture using ordinary production builds. Use
desktop and throttled mobile, cold, warm, within-30-second and expired states;
retain 30 samples per required group for benchmark claims. A new page with no
before equivalent gets absolute measurements, not an invented improvement rate.
Record median/p95, requests/bytes, all error counts, exact commits and raw evidence.

Investigate any step regression above max(10%, 50 ms), and retain the existing
warm-tree regression gate. Do not hide a missed absolute target with a favorable
percentage. Record the measured cause and next action for each miss. Unmeasured
or incomplete comparisons stay explicitly pending.

Run fixtures and repeated measurements only against disposable loopback services,
never the shared staging/production database. Keep full sweeps sequential and
avoid builds/heavy tests during timed measurements. Retain interrupted, failed
and slow evidence; resume only valid whole blocks under the runbook's rules.
Never mix hosts, exclude genuine failures or change readiness/thresholds to pass.

## Checks before calling a page complete

Use focused tests for the behavior changed, plus the repository's applicable
TypeScript, lint, unit and production-build checks. Documentation-only changes
need link/content validation, not another application benchmark. For page or
cache changes, exercise relevant cases in a real browser:

- Cold entry, repeated navigation, expiration, failed refresh and retry.
- Own save reflected in related views, same-browser invalidation, concurrent-edit
  conflict and whatever external-change freshness trigger the page promises.
- Sign-out/account switch, permission loss, scope separation and late responses.
- Back/forward, retained drafts/scroll, direct links and mobile controls.
- Streamed hydration and old-tab storage upgrades when touching shared navigation
  or persistent cache; zero unexplained console/page/required-request errors.

Changed SQL needs local RLS, visibility/output-equivalence and query-plan checks;
revision changes also need rollback/concurrency and write-overhead checks. Keep
payload and revision reads atomic. Do not increase production timeouts, disable
authorization, remove data or trigger paid research to obtain a passing test.

The PR must link its benchmark report and sanitized raw evidence, summarize
before/after values or new-page absolute values, describe freshness/invalidation
behavior and disclose pending checks and missed targets. Follow the existing
deployment runbook for application changes. A smoke pass is not a completed
performance comparison, and an accepted release exception is not a passing gate.

## Existing patterns to read before inventing another

- Query lifecycle, scope, invalidation and session state:
  `apps/web/lib/query/provider.tsx` and `store.ts`.
- Authorized SSR bootstrap and query-only navigation:
  `apps/web/components/sources/SourcesLoader.tsx` and `SourceQueryLink.tsx`.
- Small initial person read and fresh editing context:
  `apps/web/components/tree/PersonPage.tsx`.
- Persistent-cache fallback: `apps/web/lib/tree/cache.ts` and
  `apps/web/scripts/perf/cache-upgrade-correctness.mts`.
- Scroll and streamed hydration: `apps/web/components/nav/SessionScrollPane.tsx`
  and `apps/web/scripts/perf/hydration-correctness.mts`.

These are starting points, not permission to copy their unrelated data or
authorization assumptions into a new page.

# Family Insights

Open **Insights / Inzichten** in tree navigation. The page is available to all tree members at `/t/[treeId]/insights` and is read-only.

## Data and calculations

All eight topics share `apps/web/lib/insights/engine.ts`. Charts carry a calculation description, usable observations, denominator, missing/excluded counts, and evidence references. A union is one distinct recorded couple; marriage-age observations count each selected spouse separately. Record counts can therefore differ from unique people in the evidence dialog.

Branch selection includes the anchor (generation zero). Generation is shortest recorded parent/child distance. Birth-period filters exclude people without usable birth years. Union statistics include couples with at least one selected participant; children may be visible people outside the selected cohort. Connected groups use the induced cohort graph. Ancestor/descendant count cards use the entire visible lineage of the anchor, independently of birth-period filters. Comparisons disclose overlap.

Dates are validated as calendars. Partial dates yield bounds in completed years. No record of a union or child establishes single status or childlessness. Place-name differences are not proof of migration. The longest-lived list ranks by the lower lifespan bound, with uncertainty disclosed. Divorce events linked to a couple count once; conflicting dates cannot establish a decade.

## Access and AI

Statistics and evidence endpoints authenticate and recheck membership on each request, then use the caller's Supabase client. Hidden persons are excluded even for administrators. Related events are explicitly checked against visible people and partner edges. No medical queries or service-role reads occur. Divorce events paginate in batches of 1,000. Only partner relations referenced by events with visible owners are fetched, with deduplicated ID batches of 100; person-only events require no relation query.

The automatic briefing uses the existing model/fallback integration to select up to three supported metric IDs and explanation angles. Narrative templates, numbers, and charts are rendered from computed data, so briefing text cannot invent numerical claims. The question box uses the existing chat endpoint with optional `insights` context and returns additive `charts`. In this context, legacy whole-tree statistical tools and edit proposals are replaced by cohort-aware statistics/evidence tools.

Briefings use a bounded, process-local, 15-minute cache keyed by viewer, tree, visible payload and event fingerprint, filters, locale, date, and calculation version. Concurrent requests on one process share a promise. Every cache lookup follows a fresh authorization and data read. Cache entries are not shared between serverless instances; this may produce an extra briefing generation on another instance. Both automatic briefings and conversation consume existing AI limits.

No database migration or additional provider configuration is required. A route-specific skeleton announces statistics loading. An Insights error offers explicit retry without automatically reloading the document. Computed statistical highlights appear before the AI request finishes, including for sparse records; AI failure leaves these highlights, deterministic charts, and draft selections available. Retrying AI does not navigate or reload statistics. No transcripts are persisted; applying a new selection starts a new in-memory exploration. Topic switches reuse the loaded snapshot, update the shareable URL without a server navigation, and retain drafts, the conversation, and the current briefing. Initial payload and divorce-event reads run concurrently; event visibility and referenced partner relations are resolved once the payload arrives. This release has no geocoding, scheduled reports, or automatic edits.

## Verification

From `apps/web`:

```sh
npx vitest run lib/insights/__tests__ lib/ai/__tests__/chat-tools.test.ts lib/ai/__tests__/tool-fallback.test.ts lib/ai/__tests__/complete.test.ts
npx tsc --noEmit
npx eslint lib/insights components/insights 'app/t/[treeId]/insights' 'app/api/trees/[treeId]/insights'
npm run build
```

Tests include strict dates, record/people reconciliation, empty and singleton trees, overlapping branches and cycles, hidden event references, pagination, cache isolation, model failures/refusals, accessible tables, bilingual UI, and a synthetic 13,000-person benchmark. An authenticated production smoke test should exercise real-data evidence links and configured AI providers after deployment.

## Loading diagnostics

Server logs with `feature: "insights"` report `stage` (`authorization`, `payload`, `events`, `eventRelations`, `computation`, or `ai`), `durationMs`, and `outcome`. Failures include allowlisted database codes and numeric status when available; error messages, query inputs, and family records are not logged by this instrumentation. The `ai` stage includes the briefing cache lookup, rate limiting, and any model/provider fallback work.

Production log inspection on 2026-09-09 confirmed Insights render failures with PostgreSQL code `57014` (statement timeout), plus failed payload and briefing requests. Older logs do not identify the failing query stage. Do not interpret an HTTP 200 alone as successful rendering: streamed Server Component errors can occur after headers are sent. The query optimization and explicit retry improve loading behavior, but resolving the production timeout requires checking the new stage logs after deployment.

For an authenticated smoke test, record hard-navigation and repeat-navigation timings separately, marking when charts first appear and when AI selection finishes. Inspect the browser console for React hydration errors and preload warnings. The existing speculation-rules script is unchanged pending reproduction of its hydration warning.

For production builds, use a separate worktree when a development server is running, so they do not share `.next` artifacts.

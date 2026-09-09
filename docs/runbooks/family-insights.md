# Family Insights

Open **Insights / Inzichten** in tree navigation. The page is available to all tree members at `/t/[treeId]/insights` and is read-only.

## Data and calculations

All eight topics share `apps/web/lib/insights/engine.ts`. Charts carry a calculation description, usable observations, denominator, missing/excluded counts, and evidence references. A union is one distinct recorded couple; marriage-age observations count each selected spouse separately. Record counts can therefore differ from unique people in the evidence dialog.

Branch selection includes the anchor (generation zero). Generation is shortest recorded parent/child distance. Birth-period filters exclude people without usable birth years. Union statistics include couples with at least one selected participant; children may be visible people outside the selected cohort. Connected groups use the induced cohort graph. Ancestor/descendant count cards use the entire visible lineage of the anchor, independently of birth-period filters. Comparisons disclose overlap.

Dates are validated as calendars. Partial dates yield bounds in completed years. No record of a union or child establishes single status or childlessness. Place-name differences are not proof of migration. The longest-lived list ranks by the lower lifespan bound, with uncertainty disclosed. Divorce events linked to a couple count once; conflicting dates cannot establish a decade.

## Access and AI

Statistics and evidence endpoints authenticate and recheck membership on each request, then use the caller's Supabase client. Hidden persons are excluded even for administrators. Related events are explicitly checked against visible people and partner edges. No medical queries or service-role reads occur. Supabase list reads paginate in batches of 1,000.

The automatic briefing uses the existing model/fallback integration to select up to three supported metric IDs and explanation angles. Narrative templates, numbers, and charts are rendered from computed data, so briefing text cannot invent numerical claims. The question box uses the existing chat endpoint with optional `insights` context and returns additive `charts`. In this context, legacy whole-tree statistical tools and edit proposals are replaced by cohort-aware statistics/evidence tools.

Briefings use a bounded, process-local, 15-minute cache keyed by viewer, tree, visible payload and event fingerprint, filters, locale, date, and calculation version. Concurrent requests on one process share a promise. Every cache lookup follows a fresh authorization and data read. Cache entries are not shared between serverless instances; this may produce an extra briefing generation on another instance. Both automatic briefings and conversation consume existing AI limits.

No database migration or additional provider configuration is required. AI failure leaves deterministic charts available. No transcripts are persisted; navigation starts a new in-memory exploration. This release has no geocoding, scheduled reports, or automatic edits.

## Verification

From `apps/web`:

```sh
npx vitest run lib/insights/__tests__ lib/ai/__tests__/chat-tools.test.ts lib/ai/__tests__/tool-fallback.test.ts lib/ai/__tests__/complete.test.ts
npx tsc --noEmit
npx eslint lib/insights components/insights 'app/t/[treeId]/insights' 'app/api/trees/[treeId]/insights'
npm run build
```

Tests include strict dates, record/people reconciliation, empty and singleton trees, overlapping branches and cycles, hidden event references, pagination, cache isolation, model failures/refusals, accessible tables, bilingual UI, and a synthetic 13,000-person benchmark. An authenticated production smoke test should exercise real-data evidence links and configured AI providers after deployment.

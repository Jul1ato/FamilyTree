# Shared family albums

The Photos page now links to a shared-album library. Each photograph is stored once in its album and tagged to existing people. Person profiles link back to the occasion. The album detail has captions, person links, a keyboard-dismissable viewer, previous/next controls, the original photograph and the accompanying source message. Standalone portraits remain in personal galleries. Album creation is administrative in this release; there is no browser album editor yet.

## Read path and privacy

The caller-owned RPC returns at most 24 album cards or 100 photographs in one album. Lists do not fetch the full genealogy graph or original images. A private route signs 1,200-pixel previews only after caller RLS. Originals open on demand through the existing member-only record-scans route. Tables enforce same-tree foreign keys; browser writes have no policies. An album containing any hidden tagged person is omitted, including its narrative. This is intentionally conservative even for administrators.

Authorized server bootstrap seeds the existing user/tree/access-scoped `photos` query resource with distinct album parameters and the original read timestamp. Manual refresh, focus and reconnect revalidate; ordinary query invalidation continues to cover the resource. No public family cache or new global store is introduced. There are no browser writes or drafts in this release. Sources and historical explanations were imported atomically with the content.

## Validation

- Real PostgreSQL migration and RLS tests: ordinary member list/detail/person lookup; cross-tree and viewer-write denial; hidden narrative/image removal; MFA; existing source/collaboration/concurrency tests passed.
- TypeScript and ESLint: passed (existing warnings, plus deliberate native private preview image warnings).
- Full unit run initially had one timing failure under concurrent load: the existing 13k layout test measured 1,074 ms against 600 ms. The isolated rerun passed. The full deployment gate is rerun without competing builds.
- Focused UI checks cover shared person links, original links, viewer navigation/close, loaded-content retention on refresh failure, retry, focus and reconnect.
- Production build passed.
- Disposable loopback browser smoke: desktop 1440×1000 and mobile 390×844, 4× CPU, 150 ms latency, 1.6 Mbps down. List entry, decoded cover image, detail, viewer next/close, refresh and browser back/forward passed; no page errors in the final run. Initial fixture CORS and translated-selector failures were retained under `/tmp/albums-browser-first-failure.log` and `/tmp/albums-browser-selector-failure.log`. Fixture transport adapts loopback CSP/CORS; production protections are unchanged.
- Raw final smoke: `/tmp/albums-browser-results.json`; desktop list usable 156 ms, mobile 1,942 ms, one sample each. These are smoke observations, not p95 claims. Full 30-sample cold/warm/expired benchmarks, before/after profile comparisons and external permission-revocation browser journeys remain unmeasured. RLS denial and existing scope-store tests cover their underlying boundaries, not an end-to-end benchmark.

## Content

Seven anniversary photographs, 19 person tags, one separate portrait, 11 byte-verified private originals/message screenshots and 30 person-specific citations. Photo date comes from EXIF; exact celebration date and location remain unspecified. Existing avatars, vital dates, relationships and medical fields are untouched. Source-operation retry verified no duplicate research. The import script refuses an already-present album instead of duplicating records.

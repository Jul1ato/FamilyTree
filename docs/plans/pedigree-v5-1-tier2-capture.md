# V5.1 Tier 2 — real-payload capture request

Tier 1 (the implementer's deliverable) is done and green. Tiers 2 and 3
gate flipping the placement default, exactly like the V5 rollout did.
Neither can run from a synthetic fixture: `real-payload.test.ts`
auto-skips without the payload (`:34`), and even when it runs it only
`console.log`s `parentMisalignment` — it never asserts. The numbers
below come from that log plus `render-spike`, not from a test failure.

## 1. Capture the payload (Julian, ~2 minutes)

While logged in at app.stamboom.xyz:

```
GET /api/trees/<treeId>/payload?since=
```

Save the response's `.payload` field (not the whole envelope) to:

```
apps/web/lib/tree/pedigree-v3/__tests__/fixtures/julian-payload.json
```

The `__tests__/fixtures/` directory does not exist in a fresh checkout —
create it. `.gitignore:37` already covers the file, so it will not be
committed.

## 2. Run (either of us)

```sh
cd apps/web

# The real-payload test stops auto-skipping once the file exists.
npx vitest run lib/tree/pedigree-v3/__tests__/real-payload.test.ts

# Side-by-side SVGs. The -v4/-v5 suffix on the output path is new in
# V5.1 — before, the second run silently overwrote the first.
PLACEMENT=v4 npx tsx lib/tree/pedigree-v3/scripts/render-spike.ts
PLACEMENT=v5 npx tsx lib/tree/pedigree-v3/scripts/render-spike.ts
# → /tmp/julian-spike-v4.svg|.html and /tmp/julian-spike-v5.svg|.html
```

## 3. Numbers to record

**The scoreboard** — `parentMisalignment` **mean and max**, v4 vs v5.
Never `offCenterCount`: it counts units off by >1px, so a change that
halves the mean can raise the count, and it has already misled once
(deepPedigree: v5 has 14 vs v4's 11 while halving max and mean).

**The residual counters** (`V5PlacementDiag`, passed as `placeV5`'s 6th
argument). Each names a shape class V5.1 knowingly does not fix, and
each has a different follow-up:

| Counter | Expected | If not |
|---|---|---|
| `fallbackSpouseIds` | `[]` | every id is a spouse class unit formation missed — the shapes to add fixtures for |
| `fallbackShifts.count` / `.maxAbsDx` / `.byRow` | 0 | the fallback is still shoving solved rows around; `byRow` says which generations |
| `cousinDodgePx` histogram | mostly 0 | non-zero blocks physically cannot center (uncle pinned in a solved row) — sizes the M6 ε-orphan work |
| `unclassifiedAllowedIds` | small | people dropped from the layout entirely by `classifyLineage` (spouse-of-a-spouse). Pre-existing V4 behavior, now merely visible |

## 4. Tier 3 — live A/B (Julian)

At the three reported screenshot locations, compare
`?placement=v5` against `?placement=v4`:

- couple midpoints sit on their children's centers;
- the cross-canvas blue bus is gone.

Rollback stays trivial: `?placement=v4` is untouched by this change.

## What Tier 1 already established

- Full suite green: 226 passed / 8 skipped across the web package;
  `tsc --noEmit` and `eslint` clean.
- Every pre-existing golden snapshot block byte-identical (the `.snap`
  diff is additions only, zero removals; 18 → 48 keys, none lost, no
  obsolete-snapshot warning under `CI=true`). `placement-shared.ts`,
  `placement-v4.ts`, `edge-routing.ts`, `index.ts`, `layering.ts` and
  `lineage-roles.ts` are untouched, and V4's output was confirmed
  byte-identical across every fixture including the 12,374-card tree.
- perf-13k within budget under v5 (600 ms everyone / 150 ms production);
  measured ~100 ms / ~6 ms.
- Per-fixture `parentMisalignment` max, v4 → v5, **zero regressions**:
  Case A `descendantWithSpouse` 130 → **0**;
  Case B `twoAdjacentDescendantFamilies` 390 → **0**;
  Case C `secondMarriage` / `thirdMarriage` 130 → **0**;
  Case D `cousinSpouseInAncestorRow` 780 → **0**;
  `focalSiblingWithSpouse` 130 → **0**; `cousins` 780 → **0**;
  `orphanStackBetweenFamilies` 1170 → **0**;
  `wideCoupleAfterLeafSibling` 130 → **0**;
  `cousinOddParityStrip` 845 → **65**;
  `childrenByTwoMarriages` 520 → **260** (multi-trunk, weighted mean);
  `deepPedigree` 1820 → 910; `nestedOddParityStrip` 130 → 65 (the
  engineered snap residual).
- `largeSyntheticTree` (12.4k persons, the closest analogue to the real
  import) is not a golden but was measured: dead space −46%, drop-bends
  908 → 240, misalignment mean −35%, total bus length −35%, pipeline
  338 ms → 126 ms, overlaps still zero.
- `crossGenSpouseFallback` stays at 130 on purpose: it is the fixture
  that proves the Step-7 fallback still has a real job, and the diag
  reports exactly the one spouse and the one shifted card it causes.

## Known residuals and limits (measured, not hidden)

- **65 px odd-parity snap** — a nested child strip whose first+last root
  centers sum to an odd multiple of 130. Asserted at exactly 65 so it
  cannot quietly grow.
- **Multi-partner units** — one degree of freedom, several trunks 260 px
  apart. Geometrically unsatisfiable; placement takes the child-count
  weighted mean (the least-squares optimum) and the residual shows up in
  `parentMisalignment`. Same limit now applies to ancestor rows with a
  second marriage — the couple is intact, but a parent with families by
  two partners cannot center both. That is the M6 follow-up.
- **Step-6 collision scan is quadratic** — O(cousin cards × row length),
  inherited verbatim from the shared V4 machinery. ~100 ms at 12.4k
  persons, but 6× time headroom is only ~2.4× headroom in person count;
  a ~30k-person tree would breach the everyone budget. perf-13k asserts
  a fixed n and cannot detect that drift.
- **Pedigree collapse** (`collapsedSiblingBranch`) — a person one
  generation apart in the data but the same generation from the focal
  genuinely overlaps under both engines; `resolveCollisions` is the
  designed net. V5.1 at least keeps those cards on the 130 grid, where
  V4 puts them on the 65 grid.
- **Spouse-of-a-spouse** — dropped from the layout entirely by
  `classifyLineage`, pre-existing V4 behavior, now counted as
  `unclassifiedAllowedIds` instead of being invisible.

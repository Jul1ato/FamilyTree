/**
 * Milestone 0 — real-payload regression gate. Runs the FULL pipeline in
 * "production" mode against Julian's captured tree payload and asserts
 * the spike's numeric post-conditions (lint clean, no same-row overlap,
 * bbox bound, wall-time bound) plus logs the layout-metrics block so
 * refactors have a real-data before/after scoreboard.
 *
 * Capture procedure (same as scripts/render-spike.ts):
 *   The suite expects a TreePayload-shaped JSON at:
 *     apps/web/lib/tree/pedigree-v3/__tests__/fixtures/julian-payload.json
 *   Capture from `/api/trees/<treeId>/payload?since=` while logged in,
 *   dump the `.payload` field to that file, and re-run. The file is
 *   gitignored (real family data); when absent this whole suite skips.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { beforeAll, describe, expect, test } from "vitest";

import { buildIndexes, type TreeIndexes } from "../../indexes";
import type { TreePayload } from "../../types";
import { computePedigreeLayoutV3, type PedigreeV3Layout } from "../index";
import { SLOT } from "../types";
import { computeLayoutMetrics, stableStringify } from "../layout-metrics";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAYLOAD_PATH = join(HERE, "fixtures", "julian-payload.json");

// Matches render-spike.ts's default name-based focal lookup.
const FOCAL_NAME = "julian de groot";

describe.skipIf(!existsSync(PAYLOAD_PATH))(
  "real payload (julian-payload.json, production mode)",
  () => {
    let indexes: TreeIndexes;
    let layout: PedigreeV3Layout;
    let layoutMs = 0;

    beforeAll(() => {
      const payload = JSON.parse(
        readFileSync(PAYLOAD_PATH, "utf-8")
      ) as TreePayload;
      indexes = buildIndexes(payload);

      const focal = payload.persons.find((p) =>
        (p.nameLower ?? p.name.toLowerCase()).includes(FOCAL_NAME)
      );
      if (!focal) {
        throw new Error(`No person matches "${FOCAL_NAME}" in payload`);
      }

      // gensUp/gensDown 6/6 = the production tree's slider max, same as
      // the spike's defaults.
      const t0 = performance.now();
      layout = computePedigreeLayoutV3(indexes, {
        focusedId: focal.id,
        mode: "production",
        gensUp: 6,
        gensDown: 6,
      });
      layoutMs = performance.now() - t0;
    });

    test("lint clean: 0 broken edges, 0 overlaps, 0 bus collisions", () => {
      expect(layout.lint.brokenEdges).toEqual([]);
      expect(layout.lint.overlappingCards).toEqual([]);
      expect(layout.lint.crossFamilyBusCollisions).toEqual([]);
    });

    test(`no same-row adjacent pair closer than SLOT_W (${SLOT.SLOT_W} px)`, () => {
      const byY = new Map<number, number[]>();
      for (const [, n] of layout.nodes) {
        const arr = byY.get(n.y);
        if (arr) arr.push(n.x);
        else byY.set(n.y, [n.x]);
      }
      for (const [y, xs] of byY) {
        xs.sort((a, b) => a - b);
        for (let i = 1; i < xs.length; i++) {
          expect(
            xs[i] - xs[i - 1],
            `row y=${y}: cards at x=${xs[i - 1]} and x=${xs[i]} closer than SLOT_W`
          ).toBeGreaterThanOrEqual(SLOT.SLOT_W);
        }
      }
    });

    test("bbox width ≤ 12000 px", () => {
      expect(layout.bbox.w).toBeLessThanOrEqual(12000);
    });

    test("layout wall time ≤ 400 ms", () => {
      expect(layoutMs).toBeLessThanOrEqual(400);
    });

    test("layout metrics (logged for before/after comparison)", () => {
      const metrics = computeLayoutMetrics(layout.nodes, layout.edges, indexes);
      console.log(`real-payload metrics: ${stableStringify(metrics)}`);
      expect(metrics.cardCount).toBe(layout.nodes.size);
      expect(metrics.cardCount).toBeGreaterThan(0);
    });
  }
);

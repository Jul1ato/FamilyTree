import { describe, test, expect } from "vitest";
import { fnv1aHash, parentsKeyOf } from "../hash";

describe("fnv1aHash", () => {
  test("deterministic: same input always hashes to same output", () => {
    expect(fnv1aHash("hello")).toBe(fnv1aHash("hello"));
    expect(fnv1aHash("")).toBe(fnv1aHash(""));
    expect(fnv1aHash("P0A|P0B")).toBe(fnv1aHash("P0A|P0B"));
  });

  test("different inputs produce different hashes (no trivial collisions)", () => {
    expect(fnv1aHash("a")).not.toBe(fnv1aHash("b"));
    expect(fnv1aHash("P0A|P0B")).not.toBe(fnv1aHash("P0A|P0C"));
  });

  test("returns unsigned 32-bit integer", () => {
    const samples = ["", "x", "P0A|P0B", "long-string-".repeat(20)];
    for (const s of samples) {
      const h = fnv1aHash(s);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });

  test("UUID-shape keys distribute across 32 lanes without dramatic skew", () => {
    // Real genealogy parent keys look like UUID-shaped strings concatenated
    // with "|". We synthesize 200 such keys via Mulberry32 (deterministic,
    // high-entropy PRNG). With 200 keys across 32 lanes:
    //   • expected per lane = 6.25
    //   • a healthy hash hits ≥24 of 32 lanes and caps any lane at ≤16
    //     (≈2.5× the expected share, very loose)
    function mulberry32(seed: number): () => number {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    const rng = mulberry32(0xdeadbeef);
    function uuidString(): string {
      let s = "";
      for (let i = 0; i < 36; i++) {
        s += "0123456789abcdef"[Math.floor(rng() * 16)];
      }
      return s;
    }
    const counts = new Array(32).fill(0);
    for (let i = 0; i < 200; i++) {
      const key = `${uuidString()}|${uuidString()}`;
      counts[fnv1aHash(key) % 32]++;
    }
    const occupiedLanes = counts.filter((c) => c > 0).length;
    expect(occupiedLanes).toBeGreaterThanOrEqual(24);
    expect(Math.max(...counts)).toBeLessThanOrEqual(16);
  });
});

describe("parentsKeyOf", () => {
  test("order-independent (canonicalizes by sorting)", () => {
    expect(parentsKeyOf(["b", "a"])).toBe(parentsKeyOf(["a", "b"]));
    expect(parentsKeyOf(["c", "a", "b"])).toBe(parentsKeyOf(["a", "b", "c"]));
  });

  test("joins with pipe", () => {
    expect(parentsKeyOf(["a", "b"])).toBe("a|b");
    expect(parentsKeyOf(["solo"])).toBe("solo");
  });

  test("empty input → empty string", () => {
    expect(parentsKeyOf([])).toBe("");
  });

  test("does not mutate input array", () => {
    const input = ["b", "a"];
    parentsKeyOf(input);
    expect(input).toEqual(["b", "a"]);
  });

  test("paired with fnv1aHash, the same parent-set always lands on the same lane", () => {
    const lane1 = fnv1aHash(parentsKeyOf(["P1", "P2"])) % 32;
    const lane2 = fnv1aHash(parentsKeyOf(["P2", "P1"])) % 32;
    expect(lane1).toBe(lane2);
  });
});

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { feedHref } from "../href";

describe("feedHref", () => {
  test("filters to one person", () => {
    expect(feedHref("tree-1", "person-1")).toBe(
      "/t/tree-1/changes?person=person-1"
    );
  });

  test("links to the unfiltered feed", () => {
    expect(feedHref("tree-1", null)).toBe("/t/tree-1/changes");
  });
});

// page.tsx (a Server Component) calls feedHref() directly. A "use client"
// directive here turns that into a client-reference proxy that throws at
// runtime the moment pagination reaches page 2 — see href.ts's header
// comment. A unit test can't reproduce the RSC proxy itself, so this pins
// the one thing that must stay true for the call to keep working.
test("href.ts is not a client module", () => {
  const source = readFileSync(join(__dirname, "..", "href.ts"), "utf8");
  expect(source.trimStart().startsWith('"use client"')).toBe(false);
});

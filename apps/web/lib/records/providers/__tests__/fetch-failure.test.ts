import { describe, expect, it } from "vitest";
import { fetchJson, type FetchFailure } from "../types";

// Regression test for the 2026-08-29 fix: the nightly record-hints scan
// silently aborted on ~47% of nights (every reported call taking 200)
// because fetchJson swallowed the real cause of a failed call and the
// route had nothing to log or return but "it failed". These tests pin
// the contract that made the fix possible — onFailure must actually
// receive a usable code for both ways a call can fail, and the two
// existing callers that don't pass onFailure must be untouched by it.

describe("fetchJson onFailure", () => {
  it("reports kind:'network' with a real error code when the host cannot be reached", async () => {
    const failures: FetchFailure[] = [];
    // TEST-NET-1 (RFC 5737) — reserved for documentation, guaranteed
    // never to route anywhere, so this always exercises the
    // timeout/connect-failure path rather than depending on a live host
    // being down when the suite runs.
    const result = await fetchJson(
      "http://192.0.2.1/unreachable",
      {},
      500,
      (failure) => failures.push(failure)
    );

    expect(result).toBeNull();
    expect(failures).toHaveLength(1);
    expect(failures[0].kind).toBe("network");
    // The exact code is platform-dependent (connect timeout vs. abort),
    // but it must be a real code, not the "unknown" fallback that would
    // have made this fix pointless.
    expect(failures[0].code).not.toBe("unknown");
    expect(failures[0].code.length).toBeGreaterThan(0);
  });

  it("reports kind:'http' with the status code on a non-2xx response", async () => {
    const failures: FetchFailure[] = [];
    // httpbin-style: openarch itself isn't hit in tests, but the non-ok
    // branch only depends on res.ok, so any reachable 4xx/5xx proves it.
    // Using a guaranteed-local failure avoids a real network dependency.
    const originalFetch = global.fetch;
    global.fetch = (async () =>
      new Response("nope", { status: 503, statusText: "Service Unavailable" })) as typeof fetch;
    try {
      const result = await fetchJson(
        "https://example.invalid/whatever",
        {},
        500,
        (failure) => failures.push(failure)
      );
      expect(result).toBeNull();
      expect(failures).toEqual([{ kind: "http", code: "503", message: "Service Unavailable" }]);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("still returns null on failure with no onFailure passed — the other callers must be unaffected", async () => {
    const result = await fetchJson("http://192.0.2.1/unreachable", {}, 500);
    expect(result).toBeNull();
  });
});

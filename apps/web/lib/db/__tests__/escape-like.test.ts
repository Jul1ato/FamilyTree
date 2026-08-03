import { describe, expect, it } from "vitest";
import { escapeLike } from "../escape-like";

describe("escapeLike", () => {
  it("leaves an ordinary place name untouched", () => {
    expect(escapeLike("Amsterdam")).toBe("Amsterdam");
    expect(escapeLike("'s-Hertogenbosch")).toBe("'s-Hertogenbosch");
    expect(escapeLike("Bergen op Zoom")).toBe("Bergen op Zoom");
  });

  it("escapes the SQL wildcards", () => {
    expect(escapeLike("Amsterdam_Noord")).toBe("Amsterdam\\_Noord");
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("%")).toBe("\\%");
    expect(escapeLike("_")).toBe("\\_");
  });

  it("escapes PostgREST's `*` wildcard", () => {
    // PostgREST rewrites * to % before Postgres sees the pattern, so an
    // unescaped star is a wildcard even though SQL says otherwise.
    expect(escapeLike("St*r")).toBe("St\\*r");
  });

  it("escapes the escape character itself", () => {
    expect(escapeLike("Schiedam\\")).toBe("Schiedam\\\\");
    expect(escapeLike("Den Haag \\")).toBe("Den Haag \\\\");
    // A pattern ending in a lone backslash is error 22025 in Postgres,
    // so this case is a hard failure, not a mismatch.
    expect(escapeLike("Schiedam\\").endsWith("\\\\")).toBe(true);
  });

  it("escapes every metacharacter in a mixed string", () => {
    expect(escapeLike("a%b_c*d\\e")).toBe("a\\%b\\_c\\*d\\\\e");
  });

  it("is NOT idempotent — applying it twice breaks the match", () => {
    // Each pass escapes the previous pass's backslashes, so the result
    // matches the literal text `50\%` rather than `50%`. Guarding the
    // behaviour so nobody "helpfully" escapes an already-escaped value.
    expect(escapeLike(escapeLike("50%"))).toBe("50\\\\\\%");
    expect(escapeLike(escapeLike("50%"))).not.toBe(escapeLike("50%"));
  });

  it("handles the empty string", () => {
    expect(escapeLike("")).toBe("");
  });
});

// lib/ai/model3d.ts — the pieces the generate and callback routes must
// agree on: the HMAC callback token (mint/verify), the artifact path
// shape, the error-code allowlist, and the staleness rule that lets a
// dead job unblock itself.
//
// No module mocking needed — everything here is pure or reads
// process.env at call time, never at import time.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  model3dCallbackToken,
  verifyModel3dCallbackToken,
  modelPaths,
  isModelStale,
  STALE_AFTER_MS,
  coerceModel3dError,
  MODEL3D_ERRORS,
} from "@/lib/ai/model3d";

const ROW_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const ROW_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const TREE = "11111111-1111-1111-1111-111111111111";
const PERSON = "22222222-2222-2222-2222-222222222222";
const PATH_A = `${TREE}/${PERSON}/model-1700000000000.zip`;
const PATH_B = `${TREE}/${PERSON}/model-1700000099999.zip`;

let originalSecret: string | undefined;

beforeEach(() => {
  originalSecret = process.env.MODEL3D_CALLBACK_SECRET;
  process.env.MODEL3D_CALLBACK_SECRET = "test-callback-secret";
});

afterEach(() => {
  if (originalSecret === undefined) delete process.env.MODEL3D_CALLBACK_SECRET;
  else process.env.MODEL3D_CALLBACK_SECRET = originalSecret;
});

describe("model3dCallbackToken / verifyModel3dCallbackToken", () => {
  it("round-trips: a freshly minted token verifies", () => {
    const token = model3dCallbackToken(ROW_A, PATH_A);
    expect(verifyModel3dCallbackToken(ROW_A, PATH_A, token)).toBe(true);
  });

  it("rejects a tampered token of the same length", () => {
    const token = model3dCallbackToken(ROW_A, PATH_A);
    const tampered =
      (token[0] === "0" ? "1" : "0") + token.slice(1);
    expect(tampered.length).toBe(token.length);
    expect(verifyModel3dCallbackToken(ROW_A, PATH_A, tampered)).toBe(false);
  });

  it("rejects a token minted for a different row id", () => {
    const token = model3dCallbackToken(ROW_A, PATH_A);
    expect(verifyModel3dCallbackToken(ROW_B, PATH_A, token)).toBe(false);
  });

  it("rejects a token minted for a different storage path", () => {
    const token = model3dCallbackToken(ROW_A, PATH_A);
    expect(verifyModel3dCallbackToken(ROW_A, PATH_B, token)).toBe(false);
  });

  it("mint throws when MODEL3D_CALLBACK_SECRET is unset", () => {
    delete process.env.MODEL3D_CALLBACK_SECRET;
    expect(() => model3dCallbackToken(ROW_A, PATH_A)).toThrow();
  });

  it("verify returns false (never throws) when MODEL3D_CALLBACK_SECRET is unset", () => {
    const token = model3dCallbackToken(ROW_A, PATH_A); // minted while the secret is set
    delete process.env.MODEL3D_CALLBACK_SECRET;
    expect(verifyModel3dCallbackToken(ROW_A, PATH_A, token)).toBe(false);
  });

  it("rejects a length-mismatched token without throwing", () => {
    expect(() => verifyModel3dCallbackToken(ROW_A, PATH_A, "abc")).not.toThrow();
    expect(verifyModel3dCallbackToken(ROW_A, PATH_A, "abc")).toBe(false);
  });

  it("rejects an empty token", () => {
    expect(verifyModel3dCallbackToken(ROW_A, PATH_A, "")).toBe(false);
  });
});

describe("modelPaths", () => {
  it("scopes both artifacts to the tree/person folder, stamped with the epoch", () => {
    const paths = modelPaths(TREE, PERSON, 1700000000000);
    expect(paths.model).toBe(`${TREE}/${PERSON}/model-1700000000000.zip`);
    expect(paths.preview).toBe(`${TREE}/${PERSON}/preview-1700000000000.png`);
  });
});

describe("coerceModel3dError", () => {
  it("passes every known code through unchanged", () => {
    for (const code of MODEL3D_ERRORS) {
      expect(coerceModel3dError(code)).toBe(code);
    }
  });

  it("coerces junk to pipeline_error", () => {
    expect(coerceModel3dError("not_a_real_code")).toBe("pipeline_error");
    expect(coerceModel3dError(undefined)).toBe("pipeline_error");
    expect(coerceModel3dError(null)).toBe("pipeline_error");
    expect(coerceModel3dError(123)).toBe("pipeline_error");
    expect(coerceModel3dError({})).toBe("pipeline_error");
  });
});

describe("isModelStale", () => {
  const now = new Date().toISOString();
  const longAgo = new Date(Date.now() - STALE_AFTER_MS - 60_000).toISOString();

  it("a ready row is never stale, no matter how old or malformed updatedAt is", () => {
    expect(isModelStale("ready", now)).toBe(false);
    expect(isModelStale("ready", longAgo)).toBe(false);
    expect(isModelStale("ready", null)).toBe(false);
    expect(isModelStale("ready", "garbage")).toBe(false);
  });

  it("a failed row is never stale", () => {
    expect(isModelStale("failed", longAgo)).toBe(false);
    expect(isModelStale("failed", null)).toBe(false);
  });

  it("a queued row with a recent updatedAt is not stale", () => {
    expect(isModelStale("queued", now)).toBe(false);
  });

  it("a processing row with a recent updatedAt is not stale", () => {
    expect(isModelStale("processing", now)).toBe(false);
  });

  it("a queued row older than the 30-minute window is stale", () => {
    expect(isModelStale("queued", longAgo)).toBe(true);
  });

  it("a processing row older than the 30-minute window is stale", () => {
    expect(isModelStale("processing", longAgo)).toBe(true);
  });

  it("a queued row with a null updatedAt is stale", () => {
    expect(isModelStale("queued", null)).toBe(true);
  });

  it("a queued row with an unparseable updatedAt is stale", () => {
    expect(isModelStale("queued", "not-a-date")).toBe(true);
  });
});

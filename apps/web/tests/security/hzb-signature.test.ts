import { describe, it, expect } from "vitest";
import { looksLikeHzb } from "@familytree/hzb-parser";

/**
 * Builds a buffer with a valid HZB shape: 16-byte binary prefix carrying
 * the text/memo section lengths, then a CSV table header.
 */
function fakeHzb(opts: { header?: string; textLen?: number; memoLen?: number } = {}) {
  const header =
    opts.header ?? 'BEROEP,0000001215,"10-04-2026 20:33:00",ID,NAAM\r\n';
  const body = Buffer.from(header + "1,Timmerman\r\n".repeat(20), "latin1");
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(opts.textLen ?? body.length, 4);
  prefix.writeUInt32LE(opts.memoLen ?? 0, 8);
  return Buffer.concat([prefix, body]);
}

describe("looksLikeHzb", () => {
  it("accepts a well-formed HZB buffer", () => {
    expect(looksLikeHzb(fakeHzb())).toBe(true);
  });

  it("rejects a buffer that is too short to hold a header", () => {
    expect(looksLikeHzb(Buffer.from("hi"))).toBe(false);
  });

  it("rejects arbitrary binary junk", () => {
    expect(looksLikeHzb(Buffer.alloc(50_000, 0x41))).toBe(false);
  });

  it("rejects JSON", () => {
    expect(looksLikeHzb(Buffer.from(JSON.stringify({ a: 1 }).repeat(2000)))).toBe(false);
  });

  it("rejects a zip/office file (PK magic)", () => {
    const zip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(50_000, 0),
    ]);
    expect(looksLikeHzb(zip)).toBe(false);
  });

  it("rejects a valid prefix followed by a non-table first line", () => {
    expect(looksLikeHzb(fakeHzb({ header: "just some text here\r\n" }))).toBe(false);
  });

  it("rejects a declared text length that overruns the file", () => {
    expect(looksLikeHzb(fakeHzb({ textLen: 50_000_000 }))).toBe(false);
  });

  it("rejects a zero text length", () => {
    expect(looksLikeHzb(fakeHzb({ textLen: 0 }))).toBe(false);
  });
});

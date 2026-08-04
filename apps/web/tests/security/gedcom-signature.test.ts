import { describe, it, expect } from "vitest";
import { looksLikeGedcom } from "@familytree/gedcom";
import { looksLikeHzb } from "@familytree/hzb-parser";

// Mirrors hzb-signature.test.ts. The sniff runs server-side before
// megabytes reach the parser, and it is what stops an upload of the wrong
// kind from being handed to a parser that will read nonsense out of it.
//
// The cross-rejection cases at the bottom matter most: the import form
// dispatches on file extension, which a user can rename, so the two
// sniffers each have to refuse the other's format on the server.

const utf16 = (s: string, big = false) => {
  const buf = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    if (big) buf.writeUInt16BE(s.charCodeAt(i), i * 2);
    else buf.writeUInt16LE(s.charCodeAt(i), i * 2);
  }
  return buf;
};

const MINIMAL = "0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME A /B/\n0 TRLR\n";

function fakeHzb() {
  const body = Buffer.from(
    'BEROEP,0000001215,"10-04-2026 20:33:00",ID,NAAM\r\n' + "1,Timmerman\r\n".repeat(20),
    "latin1"
  );
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(body.length, 4);
  prefix.writeUInt32LE(0, 8);
  return Buffer.concat([prefix, body]);
}

describe("looksLikeGedcom", () => {
  it("accepts a minimal UTF-8 file", () => {
    expect(looksLikeGedcom(Buffer.from(MINIMAL))).toBe(true);
  });

  it("accepts CRLF line endings", () => {
    expect(looksLikeGedcom(Buffer.from(MINIMAL.replace(/\n/g, "\r\n")))).toBe(true);
  });

  it("accepts a UTF-8 BOM", () => {
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(MINIMAL)]);
    expect(looksLikeGedcom(buf)).toBe(true);
  });

  it("accepts UTF-16 in both endiannesses, with and without a BOM", () => {
    expect(looksLikeGedcom(utf16(MINIMAL))).toBe(true);
    expect(looksLikeGedcom(utf16(MINIMAL, true))).toBe(true);
    expect(
      looksLikeGedcom(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16(MINIMAL)]))
    ).toBe(true);
    expect(
      looksLikeGedcom(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16(MINIMAL, true)]))
    ).toBe(true);
  });

  it("accepts leading blank lines", () => {
    expect(looksLikeGedcom(Buffer.from("\r\n\r\n" + MINIMAL))).toBe(true);
  });

  it("rejects an empty buffer", () => {
    expect(looksLikeGedcom(Buffer.alloc(0))).toBe(false);
  });

  it("rejects arbitrary binary junk", () => {
    expect(looksLikeGedcom(Buffer.alloc(50_000, 0x41))).toBe(false);
    expect(looksLikeGedcom(Buffer.alloc(50_000, 0x00))).toBe(false);
  });

  it("rejects JSON and CSV", () => {
    expect(looksLikeGedcom(Buffer.from(JSON.stringify({ a: 1 }).repeat(2000)))).toBe(false);
    expect(looksLikeGedcom(Buffer.from("id,name\n1,Jan\n2,Anna\n"))).toBe(false);
  });

  it("rejects a zip/office file (PK magic)", () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(50_000, 0)]);
    expect(looksLikeGedcom(zip)).toBe(false);
  });

  it("rejects prose that merely mentions the marker", () => {
    expect(looksLikeGedcom(Buffer.from("a document about 0 HEAD records"))).toBe(false);
  });

  it("rejects a marker buried past the probe window", () => {
    const buf = Buffer.concat([Buffer.alloc(4096, 0x20), Buffer.from("\n" + MINIMAL)]);
    expect(looksLikeGedcom(buf)).toBe(false);
  });
});

describe("the two sniffers refuse each other's formats", () => {
  it("an HZB backup is not a GEDCOM file", () => {
    expect(looksLikeGedcom(fakeHzb())).toBe(false);
  });

  it("a GEDCOM file is not an HZB backup", () => {
    expect(looksLikeHzb(Buffer.from(MINIMAL))).toBe(false);
  });

  it("renaming does not change the answer — the bytes decide", () => {
    // The form dispatches on extension; this is why the server re-checks.
    const hzb = fakeHzb();
    const ged = Buffer.from(MINIMAL);
    expect(looksLikeGedcom(hzb) || !looksLikeHzb(hzb)).toBe(false);
    expect(looksLikeHzb(ged) || !looksLikeGedcom(ged)).toBe(false);
  });
});

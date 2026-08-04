import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeGedcom } from "../src/sniff.js";

const utf16le = (s: string) => {
  const buf = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) buf.writeUInt16LE(s.charCodeAt(i), i * 2);
  return buf;
};
const utf16be = (s: string) => {
  const buf = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) buf.writeUInt16BE(s.charCodeAt(i), i * 2);
  return buf;
};

test("accepts plain UTF-8", () => {
  assert.equal(looksLikeGedcom(Buffer.from("0 HEAD\n1 CHAR UTF-8\n0 TRLR\n")), true);
});

test("accepts a UTF-8 BOM", () => {
  const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("0 HEAD\n")]);
  assert.equal(looksLikeGedcom(buf), true);
});

test("accepts CRLF line endings", () => {
  assert.equal(looksLikeGedcom(Buffer.from("0 HEAD\r\n1 SOUR X\r\n")), true);
});

test("accepts UTF-16LE with and without a BOM", () => {
  assert.equal(looksLikeGedcom(utf16le("0 HEAD\n")), true);
  assert.equal(
    looksLikeGedcom(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16le("0 HEAD\n")])),
    true
  );
});

test("accepts UTF-16BE with and without a BOM", () => {
  assert.equal(looksLikeGedcom(utf16be("0 HEAD\n")), true);
  assert.equal(
    looksLikeGedcom(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be("0 HEAD\n")])),
    true
  );
});

test("accepts a leading blank line", () => {
  assert.equal(looksLikeGedcom(Buffer.from("\n\n0 HEAD\n")), true);
});

test("rejects an HZB backup, JSON, and binary noise", () => {
  assert.equal(looksLikeGedcom(Buffer.from("HAZADATA BACKUP\nPERSOON\n")), false);
  assert.equal(looksLikeGedcom(Buffer.from('{"persons":[]}')), false);
  assert.equal(looksLikeGedcom(Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06])), false);
});

test("rejects `0 HEAD` that is not at the start of a line", () => {
  assert.equal(looksLikeGedcom(Buffer.from("this file mentions 0 HEAD in prose")), false);
});

test("rejects an empty or near-empty buffer", () => {
  assert.equal(looksLikeGedcom(Buffer.alloc(0)), false);
  assert.equal(looksLikeGedcom(Buffer.from("0 HE")), false);
});

test("rejects a GEDCOM marker that appears past the probe window", () => {
  const buf = Buffer.concat([Buffer.alloc(2048, 0x20), Buffer.from("\n0 HEAD\n")]);
  assert.equal(looksLikeGedcom(buf), false);
});

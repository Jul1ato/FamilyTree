import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeGedcom, decodeAnsel, readDeclaredCharset } from "../src/encoding.js";
import type { GedcomWarning } from "../src/types.js";

const header = (charset: string) => `0 HEAD\n1 CHAR ${charset}\n`;

test("reads the declared charset out of the header", () => {
  assert.equal(readDeclaredCharset(Buffer.from(header("ANSEL"))), "ANSEL");
  assert.equal(readDeclaredCharset(Buffer.from(header("UTF-8"))), "UTF-8");
  assert.equal(readDeclaredCharset(Buffer.from("0 HEAD\n")), null);
});

test("a BOM beats the declaration, and says so", () => {
  // Declares ANSEL, ships a UTF-8 BOM. The bytes win.
  const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(header("ANSEL"))]);
  const r = decodeGedcom(buf);
  assert.equal(r.detected, "utf-8");
  assert.equal(r.declared, "ANSEL");
  assert.ok(r.warnings.some((w) => w.code === "encoding_declared_mismatch"));
});

test("UTF-16LE decodes and the header declaration is not a conflict", () => {
  const text = header("UNICODE") + "0 @I1@ INDI\n1 NAME Käthe /Müller/\n0 TRLR\n";
  const body = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i++) body.writeUInt16LE(text.charCodeAt(i), i * 2);
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), body]);

  const r = decodeGedcom(buf);
  assert.equal(r.detected, "utf-16le");
  assert.ok(r.text.includes("Müller"));
  assert.equal(
    r.warnings.some((w) => w.code === "encoding_declared_mismatch"),
    false
  );
});

test("BOM-less UTF-16BE is detected from the first two bytes", () => {
  const text = "0 HEAD\n0 TRLR\n";
  const body = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i++) body.writeUInt16BE(text.charCodeAt(i), i * 2);
  const r = decodeGedcom(body);
  assert.equal(r.detected, "utf-16be");
  assert.ok(r.text.startsWith("0 HEAD"));
});

test("UTF-8 is detected from byte evidence even when ANSI is declared", () => {
  const buf = Buffer.from(header("ANSI") + "1 NAME José\n", "utf8");
  const r = decodeGedcom(buf);
  assert.equal(r.detected, "utf-8");
  assert.ok(r.text.includes("José"));
});

test("CP1252 is the fallback for high bytes that are not valid UTF-8", () => {
  const buf = Buffer.concat([
    Buffer.from(header("ANSI") + "1 NAME Jos"),
    Buffer.from([0xe9]), // é in CP1252, invalid as a lone UTF-8 byte
    Buffer.from("\n"),
  ]);
  const r = decodeGedcom(buf);
  assert.equal(r.detected, "cp1252");
  assert.ok(r.text.includes("José"));
});

test("a pure-ASCII file honours its declaration rather than guessing", () => {
  const r = decodeGedcom(Buffer.from(header("ANSEL") + "1 NAME Jan /Rozen/\n"));
  assert.equal(r.detected, "ansel");
  assert.ok(r.text.includes("Jan /Rozen/"));
});

// ─── ANSEL byte-level goldens ─────────────────────────────────────────
//
// The diacritic-before-base rule is the one thing every naive ANSEL
// decoder gets wrong, so these are byte-exact.

function ansel(bytes: number[]): { text: string; warnings: GedcomWarning[] } {
  const warnings: GedcomWarning[] = [];
  return { text: decodeAnsel(Uint8Array.from(bytes), warnings), warnings };
}

test("ANSEL combining marks precede their base character", () => {
  // 0xE2 = acute, then 'e'  →  "é"
  assert.equal(ansel([0xe2, 0x65]).text, "é");
  // 0xE8 = diaeresis, then 'u'  →  "ü"
  assert.equal(ansel([0xe8, 0x75]).text, "ü");
  // 0xF0 = cedilla, then 'c'  →  "ç"
  assert.equal(ansel([0xf0, 0x63]).text, "ç");
});

test("ANSEL output is NFC-normalized", () => {
  const out = ansel([0xe2, 0x65]).text;
  assert.equal(out.length, 1, "é must be one composed code point, not e + U+0301");
  assert.equal(out.normalize("NFC"), out);
});

test("stacked ANSEL diacritics keep their source order after the base", () => {
  // macron + acute + 'o'
  const out = ansel([0xe5, 0xe2, 0x6f]).text;
  assert.equal(out.normalize("NFD"), "ṓ");
});

test("ANSEL graphic characters decode as themselves", () => {
  assert.equal(ansel([0xa5, 0xb5]).text, "Ææ");
  assert.equal(ansel([0xa2, 0xb2]).text, "Øø");
  assert.equal(ansel([0xc7]).text, "ß");
});

test("an unknown ANSEL byte warns instead of silently vanishing", () => {
  const { text, warnings } = ansel([0x41, 0x9f, 0x42]);
  assert.equal(text, "A�B");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, "encoding_ansel_unknown_byte");
  assert.equal(warnings[0].params?.byte, "0x9F");
});

test("a trailing ANSEL diacritic with no base character is still preserved", () => {
  assert.equal(ansel([0x65, 0xe2]).text.normalize("NFD"), "é");
});

test("undecodable UTF-8 bytes are counted, not swallowed", () => {
  const buf = Buffer.concat([
    Buffer.from("0 HEAD\n1 CHAR UTF-8\n1 NAME José "),
    Buffer.from([0xc3, 0x28]), // truncated sequence
    Buffer.from("\n"),
  ]);
  const r = decodeGedcom(buf);
  const bad = r.warnings.find((w) => w.code === "encoding_undecodable_byte");
  assert.ok(bad, "expected an undecodable-byte warning");
  assert.ok(Number(bad!.params?.count) >= 1);
});

test("an unrecognised charset declaration is reported", () => {
  const r = decodeGedcom(Buffer.from(header("KOI8-R") + "0 TRLR\n"));
  assert.ok(r.warnings.some((w) => w.code === "encoding_unknown_charset"));
});

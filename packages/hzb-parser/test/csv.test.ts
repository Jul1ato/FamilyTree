import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsvRow } from "../src/csv.js";

test("parses plain unquoted row", () => {
  assert.deepEqual(parseCsvRow("1,foo,bar"), ["1", "foo", "bar"]);
});

test("keeps embedded comma inside quoted field", () => {
  assert.deepEqual(parseCsvRow('1,"Groot, de",M'), ["1", "Groot, de", "M"]);
});

test("handles escaped quote inside quoted field", () => {
  assert.deepEqual(parseCsvRow('1,"say ""hi""",end'), ["1", 'say "hi"', "end"]);
});

test("emits empty trailing field on trailing comma", () => {
  assert.deepEqual(parseCsvRow("1,2,"), ["1", "2", ""]);
});

test("emits empty fields for consecutive commas", () => {
  assert.deepEqual(parseCsvRow("1,,,,x"), ["1", "", "", "", "x"]);
});

test("single field no commas", () => {
  assert.deepEqual(parseCsvRow("solo"), ["solo"]);
});

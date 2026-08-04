import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFamilies } from "../src/fam-builder.js";
import type { GedcomEdge, GedcomPerson, Gender, RelationKind } from "../src/types.js";

let order = 0;
const person = (xref: string, gender: Gender = "X"): GedcomPerson => ({
  xref,
  name: xref,
  firstName: "",
  middleName: "",
  surname: "",
  nickname: "",
  gender,
  birth: null,
  birthPlace: null,
  death: null,
  deathPlace: null,
  alive: null,
  notes: "",
  sourceRefs: [],
  order: ++order,
});

const edge = (kind: RelationKind, p1: string, p2: string): GedcomEdge => ({
  kind,
  p1,
  p2,
  famXref: null,
  relationshipType: null,
  relationshipTypeRaw: null,
  marriageFlag: false,
  marriage: null,
  marriagePlace: null,
  isEnded: false,
  end: null,
  endPlace: null,
  notes: "",
  order: ++order,
});

test("a partner edge becomes one family with slots by gender", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V")],
    [edge("partner", "@I1@", "@I2@")]
  );
  assert.equal(families.length, 1);
  assert.equal(families[0].husb, "@I1@");
  assert.equal(families[0].wife, "@I2@");
});

test("slots follow gender regardless of edge order", () => {
  const { families } = buildFamilies(
    [person("@I1@", "V"), person("@I2@", "M")],
    [edge("partner", "@I1@", "@I2@")]
  );
  assert.equal(families[0].husb, "@I2@");
  assert.equal(families[0].wife, "@I1@");
});

test("a same-sex couple keeps both spouses, deterministically, and warns", () => {
  const { families, warnings } = buildFamilies(
    [person("@I2@", "M"), person("@I1@", "M")],
    [edge("partner", "@I2@", "@I1@")]
  );
  assert.equal(families[0].husb, "@I1@", "sorted xref order, so the file is reproducible");
  assert.equal(families[0].wife, "@I2@");
  assert.ok(warnings.some((w) => w.code === "same_sex_slot_assignment"));
});

test("children attach to their parents' existing family", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V"), person("@I3@")],
    [edge("partner", "@I1@", "@I2@"), edge("parent_child", "@I3@", "@I1@"), edge("parent_child", "@I3@", "@I2@")]
  );
  assert.equal(families.length, 1);
  assert.deepEqual(families[0].children, ["@I3@"]);
});

test("parents who were never partners still get one shared family", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V"), person("@I3@")],
    [edge("parent_child", "@I3@", "@I1@"), edge("parent_child", "@I3@", "@I2@")]
  );
  assert.equal(families.length, 1);
  assert.equal(families[0].edge, null);
  assert.deepEqual(families[0].children, ["@I3@"]);
});

test("siblings with the same single parent share one family", () => {
  const { families } = buildFamilies(
    [person("@I1@", "V"), person("@I2@"), person("@I3@")],
    [edge("parent_child", "@I2@", "@I1@"), edge("parent_child", "@I3@", "@I1@")]
  );
  assert.equal(families.length, 1);
  assert.equal(families[0].husb, null);
  assert.equal(families[0].wife, "@I1@");
  assert.deepEqual(families[0].children, ["@I2@", "@I3@"]);
});

test("a childless couple still exports as a family", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V")],
    [edge("partner", "@I1@", "@I2@")]
  );
  assert.equal(families.length, 1);
  assert.deepEqual(families[0].children, []);
});

test("three parents produce a partnered family plus a single-parent one", () => {
  const { families, warnings } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V"), person("@I3@", "M"), person("@I4@")],
    [
      edge("partner", "@I1@", "@I2@"),
      edge("parent_child", "@I4@", "@I1@"),
      edge("parent_child", "@I4@", "@I2@"),
      edge("parent_child", "@I4@", "@I3@"),
    ]
  );
  assert.equal(families.length, 2);
  // Every parent edge survives: the child has a FAMC into both families.
  const withChild = families.filter((f) => f.children.includes("@I4@"));
  assert.equal(withChild.length, 2);
  const spouseSets = withChild.map((f) => [...f.spouses].sort().join(","));
  assert.deepEqual(spouseSets.sort(), ["@I1@,@I2@", "@I3@"]);
  assert.ok(warnings.some((w) => w.code === "extra_parents"));
});

test("FAMS and FAMC indexes cover every membership", () => {
  const { fams, famc } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V"), person("@I3@")],
    [edge("partner", "@I1@", "@I2@"), edge("parent_child", "@I3@", "@I1@"), edge("parent_child", "@I3@", "@I2@")]
  );
  assert.deepEqual(fams.get("@I1@"), ["@F1@"]);
  assert.deepEqual(fams.get("@I2@"), ["@F1@"]);
  assert.deepEqual(famc.get("@I3@"), ["@F1@"]);
});

test("family numbering depends on content, not on input order", () => {
  const persons = [person("@I1@", "M"), person("@I2@", "V"), person("@I3@", "M"), person("@I4@", "V")];
  const a = buildFamilies(persons, [edge("partner", "@I1@", "@I2@"), edge("partner", "@I3@", "@I4@")]);
  const b = buildFamilies(persons, [edge("partner", "@I3@", "@I4@"), edge("partner", "@I1@", "@I2@")]);
  const key = (r: typeof a) => r.families.map((f) => `${f.xref}:${[...f.spouses].sort().join(",")}`);
  assert.deepEqual(key(a), key(b));
});

test("edges pointing at unknown persons are skipped, not exported as dangling", () => {
  const { families } = buildFamilies([person("@I1@", "M")], [edge("partner", "@I1@", "@I9@")]);
  assert.equal(families.length, 0);
});

test("lives_with is a family too", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V")],
    [edge("lives_with", "@I1@", "@I2@")]
  );
  assert.equal(families.length, 1);
  assert.equal(families[0].edge?.kind, "lives_with");
});

test("`other` edges are not families — they are associations", () => {
  const { families } = buildFamilies(
    [person("@I1@", "M"), person("@I2@", "V")],
    [edge("other", "@I1@", "@I2@")]
  );
  assert.equal(families.length, 0);
});

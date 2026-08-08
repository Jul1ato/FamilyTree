import { test, expect } from "vitest";
import { buildPrintModel, PRINT_MAX_CARDS } from "../print-model";
import { SLOT } from "../pedigree-v3";
import {
  descendantWithSpouse,
  largeSyntheticTree,
  threeGenPedigree,
} from "../pedigree-v3/__tests__/fixtures";

// The print model is the only thing standing between a layout and a
// sheet of paper. What these check is the part that has no second
// chance: a chart that goes out as a PDF cannot be re-rendered after
// someone notices a card sitting off the page.

test("every card lands inside the reported page box", () => {
  const fx = descendantWithSpouse();
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
  });
  expect(model.kind).toBe("ok");
  if (model.kind !== "ok") return;

  expect(model.cards.length).toBe(6);
  for (const c of model.cards) {
    expect(c.left, `${c.id} left`).toBeGreaterThanOrEqual(0);
    expect(c.top, `${c.id} top`).toBeGreaterThanOrEqual(0);
    expect(c.left + SLOT.CARD_W, `${c.id} right`).toBeLessThanOrEqual(
      model.width
    );
    expect(c.top + SLOT.CARD_H, `${c.id} bottom`).toBeLessThanOrEqual(
      model.height
    );
  }
});

test("the heading names the couple, not just the root", () => {
  const fx = descendantWithSpouse();
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
  });
  if (model.kind !== "ok") throw new Error("expected ok");
  expect(model.rootName).toBe("F");
  expect(model.partnerName).toBe("FS");
  expect(model.genSpan).toBe(3);
  expect(model.personCount).toBe(6);
});

test("an unpartnered root has no partner name", () => {
  const fx = threeGenPedigree();
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
  });
  if (model.kind !== "ok") throw new Error("expected ok");
  expect(model.partnerName).toBeNull();
});

test("connectors survive as path data", () => {
  const fx = descendantWithSpouse();
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
  });
  if (model.kind !== "ok") throw new Error("expected ok");
  // Six people in three generations: there is no arrangement of them
  // that needs no lines, so an empty family path means the edge groups
  // were dropped somewhere between the router and the page.
  expect(model.paths.family.length).toBeGreaterThan(0);
  expect(model.paths.family.startsWith("M")).toBe(true);
});

// The guard that keeps a 13k-person "everyone" request from becoming a
// minute of server time and a document nobody can read. It must fire on
// the FILTER, before the layout runs — which is what this asserts by
// timing nothing and instead checking that a tree far past the cap comes
// back with a count rather than a chart.
test("an oversized view is refused, with the count that refused it", () => {
  const fx = largeSyntheticTree();
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "everyone",
  });
  expect(model.kind).toBe("too-large");
  if (model.kind !== "too-large") return;
  expect(model.personCount).toBe(fx.personCount);
  expect(model.personCount).toBeGreaterThan(PRINT_MAX_CARDS);
});

test("the cap is a threshold, not a hard-coded tree size", () => {
  const fx = descendantWithSpouse();
  // Six people, cap of five.
  const refused = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
    maxCards: 5,
  });
  expect(refused.kind).toBe("too-large");
  const allowed = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
    maxCards: 6,
  });
  expect(allowed.kind).toBe("ok");
});

test("an unknown person is empty, not a crash", () => {
  const fx = descendantWithSpouse();
  const model = buildPrintModel(fx.indexes, {
    focusedId: "nobody",
    mode: "branch",
  });
  expect(model.kind).toBe("empty");
});

test("gensDown reaches the model, not just the layout", () => {
  const fx = descendantWithSpouse();
  // F + FS + D + DS, without D's two children.
  const model = buildPrintModel(fx.indexes, {
    focusedId: fx.focal,
    mode: "branch",
    gensDown: 1,
  });
  if (model.kind !== "ok") throw new Error("expected ok");
  expect(model.cards.map((c) => c.id).sort()).toEqual(["D", "DS", "F", "FS"]);
});

import type { PartnerEdgeInfo, TreeIndexes } from "../../indexes";
import { partnerEdgeKey } from "../../indexes";
import type { PartnerRelationshipType, TreePerson } from "../../types";

// Synthetic test graphs for pedigree-v3 algorithm phases. Each
// fixture builds a TreeIndexes-shaped object with just the fields
// the algorithm reads (personById, parentsOf, childrenOf, partnersOf,
// partnerMarriage). Person records are minimal stubs.

function person(id: string, name: string): TreePerson {
  return {
    id,
    name,
    gender: "X",
    nickname: "",
    firstName: name,
    middleName: "",
    surname: "",
    birth: null,
    birthRaw: null,
    birthPlace: null,
    death: null,
    deathRaw: null,
    deathPlace: null,
    alive: null,
    notes: null,
    isPlaceholder: false,
    avatarPath: null,
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

interface Builder {
  add(id: string, name?: string): Builder;
  parent(child: string, parent: string): Builder;
  partner(a: string, b: string): Builder;
  // Attaches marriage metadata to an already-`partner`'d pair — mirrors
  // real `partnerMarriage` entries (indexes.ts). Does NOT call
  // `partner()` itself; call both when a fixture needs a dated couple.
  marriage(
    a: string,
    b: string,
    opts?: {
      date?: string;
      endDate?: string;
      relationshipType?: PartnerRelationshipType;
    }
  ): Builder;
  // Sets birth/death on an already-`add`'d person. Format matches
  // displayableDate output (fetch.ts): "YYYY", "YYYY-MM", "YYYY-MM-DD".
  birth(id: string, date: string): Builder;
  death(id: string, date: string): Builder;
  build(): TreeIndexes;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
};

function builder(): Builder {
  const personById = new Map<string, TreePerson>();
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  const partnerMarriage = new Map<string, PartnerEdgeInfo>();
  const built: Builder = {
    add(id, name = id) {
      personById.set(id, person(id, name));
      return this;
    },
    parent(child, parent) {
      push(parentsOf, child, parent);
      push(childrenOf, parent, child);
      return this;
    },
    partner(a, b) {
      push(partnersOf, a, b);
      push(partnersOf, b, a);
      return this;
    },
    marriage(a, b, opts = {}) {
      partnerMarriage.set(partnerEdgeKey(a, b), {
        date: opts.date ?? null,
        place: null,
        isEnded: opts.endDate != null,
        endDate: opts.endDate ?? null,
        endPlace: null,
        relationshipType: opts.relationshipType ?? null,
      });
      return this;
    },
    birth(id, date) {
      const p = personById.get(id);
      if (p) p.birth = date;
      return this;
    },
    death(id, date) {
      const p = personById.get(id);
      if (p) p.death = date;
      return this;
    },
    build() {
      return {
        personById,
        parentsOf,
        childrenOf,
        partnersOf,
        partnerMarriage,
      };
    },
  };
  return built;
}

// Fixture 1 — Nuclear family.
//   parents: P1, P2 (couple)
//   children: focal (F), sibling (S)
export function nuclearFamily(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("P1").add("P2").add("F").add("S")
    .partner("P1", "P2")
    .parent("F", "P1").parent("F", "P2")
    .parent("S", "P1").parent("S", "P2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture 2 — 3-generation pedigree.
//   gen 0: 4 grandparents (GP1+GP2 paired, GM1+GM2 paired)
//   gen 1: father (child of GP1+GP2), mother (child of GM1+GM2), partnered
//   gen 2: focal F
export function threeGenPedigree(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("GP1").add("GP2").add("GM1").add("GM2").add("Dad").add("Mom").add("F")
    .partner("GP1", "GP2")
    .partner("GM1", "GM2")
    .partner("Dad", "Mom")
    .parent("Dad", "GP1").parent("Dad", "GP2")
    .parent("Mom", "GM1").parent("Mom", "GM2")
    .parent("F", "Dad").parent("F", "Mom")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture 3 — Cousins.
//   3-gen pedigree as above, plus:
//   each grandparent couple has a 2nd child (uncle/aunt)
//   each uncle/aunt has 2 children (cousins)
export function cousins(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    // gen 0
    .add("GP1").add("GP2").add("GM1").add("GM2")
    .partner("GP1", "GP2").partner("GM1", "GM2")
    // gen 1
    .add("Dad").add("Mom").add("PUncle").add("MAunt")
    .parent("Dad", "GP1").parent("Dad", "GP2")
    .parent("PUncle", "GP1").parent("PUncle", "GP2")
    .parent("Mom", "GM1").parent("Mom", "GM2")
    .parent("MAunt", "GM1").parent("MAunt", "GM2")
    .partner("Dad", "Mom")
    // gen 2
    .add("F").add("PCousin1").add("PCousin2").add("MCousin1").add("MCousin2")
    .parent("F", "Dad").parent("F", "Mom")
    .parent("PCousin1", "PUncle").parent("PCousin2", "PUncle")
    .parent("MCousin1", "MAunt").parent("MCousin2", "MAunt")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture 4 — Convergence stress: focal has parents whose ancestors
// only share at depth 4. (No actual shared ancestor in this fixture
// — it's meant to verify that V2's bug doesn't recur, i.e. both
// lineages render symmetrically.)
export function deepPedigree(): { indexes: TreeIndexes; focal: string } {
  const b = builder();
  // gen 0 (great-great-grandparents): 2 sets per side
  b.add("LL1").add("LL2").add("LL3").add("LL4")
   .add("RR1").add("RR2").add("RR3").add("RR4")
   .partner("LL1", "LL2").partner("LL3", "LL4")
   .partner("RR1", "RR2").partner("RR3", "RR4");
  // gen 1 (great-grandparents): 2 per side
  b.add("LP1").add("LP2").add("RP1").add("RP2")
   .partner("LP1", "LP2").partner("RP1", "RP2")
   .parent("LP1", "LL1").parent("LP1", "LL2")
   .parent("LP2", "LL3").parent("LP2", "LL4")
   .parent("RP1", "RR1").parent("RP1", "RR2")
   .parent("RP2", "RR3").parent("RP2", "RR4");
  // gen 2 (grandparents): 2 per side, each with their own ancestor pair
  b.add("LG1").add("LG2").add("RG1").add("RG2")
   .partner("LG1", "LG2").partner("RG1", "RG2")
   .parent("LG1", "LP1").parent("LG1", "LP2")
   .parent("RG1", "RP1").parent("RG1", "RP2");
  // LG2 and RG2 also need parents for the symmetric width fixture.
  // Add another LP-like couple for each.
  b.add("LP3").add("LP4").add("RP3").add("RP4")
   .partner("LP3", "LP4").partner("RP3", "RP4")
   .parent("LG2", "LP3").parent("LG2", "LP4")
   .parent("RG2", "RP3").parent("RG2", "RP4");
  // And great-greats for those:
  b.add("LL5").add("LL6").add("LL7").add("LL8")
   .add("RR5").add("RR6").add("RR7").add("RR8")
   .partner("LL5", "LL6").partner("LL7", "LL8")
   .partner("RR5", "RR6").partner("RR7", "RR8")
   .parent("LP3", "LL5").parent("LP3", "LL6")
   .parent("LP4", "LL7").parent("LP4", "LL8")
   .parent("RP3", "RR5").parent("RP3", "RR6")
   .parent("RP4", "RR7").parent("RP4", "RR8");
  // gen 3 (parents)
  b.add("Dad").add("Mom").partner("Dad", "Mom")
   .parent("Dad", "LG1").parent("Dad", "LG2")
   .parent("Mom", "RG1").parent("Mom", "RG2");
  // gen 4 (focal)
  b.add("F").parent("F", "Dad").parent("F", "Mom");
  return { indexes: b.build(), focal: "F" };
}

// Fixture 5 — Cycle (adversarial bad data).
//   A is parent of B; B is parent of A.
export function cycle(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("A").add("B")
    .parent("A", "B").parent("B", "A")
    .build();
  return { indexes: ix, focal: "A" };
}

// Fixture — Childless ancestor-sibling alongside focal-line ancestor.
// Mirrors the shape from screenshot 1.19.png:
//   focal F has parent A (ancestor) and aunt C (ancestor-sibling).
//   A and C share parents P1+P2 (a couple, both ancestors of F).
//   C has NO descendants in the focal-line slice (childless or filtered).
//
// Pre-fix bug: C is "orphan" (no placed children at the time
// placeAncestorRow(g=-1) builds its units), so bboxCenter([])=0 anchors
// her at desiredCenter=0. The shift-everyone-left cascade then drags A
// off focal's center, and the P1+P2 couple lands off-center over the
// kids. Visually: kids not under their parents.
export function childlessAncestorSibling(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("A").add("C").add("P1").add("P2")
    .partner("P1", "P2")
    .parent("A", "P1").parent("A", "P2")
    .parent("C", "P1").parent("C", "P2")
    .parent("F", "A")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture — Focal with two siblings, no other relatives.
// Mirrors the shape relevant to screenshot 1.20.png:
//   focal F has 2 siblings S1, S2 sharing parents P1+P2.
//
// Pre-fix bug: placeFocalGenSiblings appends siblings to the right of
// focal unconditionally. So focal at x=0, S1 at +SLOT, S2 at +2*SLOT.
// The sibling group bbox-center is biased rightward of focal, so the
// parent couple P1+P2 (centered over [F, S1, S2]) drifts right of F.
// Each generation upstream inherits the drift.
export function focalWithTwoSiblings(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("S1").add("S2").add("P1").add("P2")
    .partner("P1", "P2")
    .parent("F", "P1").parent("F", "P2")
    .parent("S1", "P1").parent("S1", "P2")
    .parent("S2", "P1").parent("S2", "P2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture — Asymmetric paternal/maternal sibling counts.
// Mirrors the shape from screenshot 1.122.png: focal has both parents
// classified as ancestors (so M+D form a couple in placeAncestorRow),
// each side has its own grandparents, and the paternal side has 2
// uncles vs. the maternal side's 1 aunt. The orphan ancestor-siblings
// (uncles/aunt) extend each side's row width unequally, so the
// paternal grandparent couple's desiredCenter sits noticeably to the
// right of where it ends up after the MAX_INTER_UNIT_GAP=0 cap pulls
// it tight against the maternal grandparent couple — visible in the
// real-world screenshot as a parent couple drifting left of their
// kids' bbox-center, with a bus that bends rightward to reach them.
export function widePaternalSide(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("M").add("D")
    .add("MS")
    .add("DS1").add("DS2")
    .add("P1").add("P2")
    .add("P3").add("P4")
    .partner("M", "D")
    .partner("P1", "P2")
    .partner("P3", "P4")
    .parent("M", "P1").parent("M", "P2")
    .parent("MS", "P1").parent("MS", "P2")
    .parent("D", "P3").parent("D", "P4")
    .parent("DS1", "P3").parent("DS1", "P4")
    .parent("DS2", "P3").parent("DS2", "P4")
    .parent("F", "M").parent("F", "D")
    .build();
  return { indexes: ix, focal: "F" };
}

// Fixture — Orphan stack between two families (V5 review finding).
// Gen -3 has two couples: A1a+A1b (whose 12 children — MGf plus 11
// childless siblings — spread the gen -2 row wide, pulling A1's
// desired center far left) and A2a+A2b (parents of MGm). GGG (gen -4)
// has four childless children S1..S4 — ancestor-siblings at gen -3
// whose via-sibling is A2a. All four must stack flush against the A2
// couple. A nearest-unit anchor scan instead glues the stack's far
// members (S1, S2) to the unrelated A1 couple, tearing the sibling
// group apart across the row gap.
export function orphanStackBetweenFamilies(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const b = builder()
    .add("F").add("Pa").add("Pb")
    .add("MGf").add("MGm")
    .add("A1a").add("A1b")
    .add("A2a").add("A2b")
    .add("GGG")
    .partner("Pa", "Pb")
    .partner("MGf", "MGm")
    .partner("A1a", "A1b")
    .partner("A2a", "A2b")
    .parent("F", "Pa").parent("F", "Pb")
    .parent("Pa", "MGf").parent("Pa", "MGm")
    .parent("MGf", "A1a").parent("MGf", "A1b")
    .parent("MGm", "A2a").parent("MGm", "A2b")
    .parent("A2a", "GGG");
  for (let i = 1; i <= 11; i++) {
    b.add(`B${i}`).parent(`B${i}`, "A1a").parent(`B${i}`, "A1b");
  }
  for (let i = 1; i <= 4; i++) {
    b.add(`S${i}`).parent(`S${i}`, "GGG");
  }
  return { indexes: b.build(), focal: "F" };
}

// Fixture — Large synthetic tree, sized like the real 13k-person HZB
// import, for perf tests. Fully deterministic (no randomness):
//   • full ahnentafel to depth 10 (2046 ancestors, 1023 couples)
//   • one ancestor-sibling + married-in spouse per ancestor couple
//   • each ancestor-sibling pair: 2 children, each with a spouse and
//     2 children of their own (cousin subtrees, 2 gens deep)
//   • focal descendants: 3 kids × 3 kids × 2 kids × 2 kids, spouses
//     at every level above the last
// ≈ 12.4k persons total. The generator returns the exact count so the
// perf test can log it.
export function largeSyntheticTree(): {
  indexes: TreeIndexes;
  focal: string;
  personCount: number;
} {
  const b = builder();
  let count = 0;
  const add = (id: string) => {
    b.add(id);
    count++;
    return id;
  };

  const focal = add("X0");

  // ── Ancestors: full binary ahnentafel, depth 10 ──────────────────
  // Ahnentafel numbering: person k has parents 2k and 2k+1.
  const MAX_AHNEN = 2 ** 11; // exclusive bound → depth 10
  for (let k = 2; k < MAX_AHNEN; k++) add(`A${k}`);
  b.parent(focal, "A2").parent(focal, "A3").partner("A2", "A3");
  for (let k = 2; k < MAX_AHNEN / 2; k++) {
    b.parent(`A${k}`, `A${2 * k}`).parent(`A${k}`, `A${2 * k + 1}`);
    b.partner(`A${2 * k}`, `A${2 * k + 1}`);
  }

  // ── Ancestor-siblings + cousin subtrees ──────────────────────────
  // For each ancestor couple (even k pairs with k+1), one extra child.
  for (let k = 2; k < MAX_AHNEN; k += 2) {
    const sib = add(`S${k}`);
    b.parent(sib, `A${k}`).parent(sib, `A${k + 1}`);
    const sibSpouse = add(`SS${k}`);
    b.partner(sib, sibSpouse);
    for (let c = 0; c < 2; c++) {
      const kid = add(`C${k}_${c}`);
      b.parent(kid, sib).parent(kid, sibSpouse);
      const kidSpouse = add(`CS${k}_${c}`);
      b.partner(kid, kidSpouse);
      for (let g = 0; g < 2; g++) {
        const gk = add(`G${k}_${c}_${g}`);
        b.parent(gk, kid).parent(gk, kidSpouse);
      }
    }
  }

  // ── Focal descendants: 3 × 3 × 2 × 2 with spouses ────────────────
  const focalSpouse = add("XS0");
  b.partner(focal, focalSpouse);
  for (let i = 0; i < 3; i++) {
    const d1 = add(`D${i}`);
    b.parent(d1, focal).parent(d1, focalSpouse);
    const d1s = add(`DS${i}`);
    b.partner(d1, d1s);
    for (let j = 0; j < 3; j++) {
      const d2 = add(`D${i}_${j}`);
      b.parent(d2, d1).parent(d2, d1s);
      const d2s = add(`DS${i}_${j}`);
      b.partner(d2, d2s);
      for (let k = 0; k < 2; k++) {
        const d3 = add(`D${i}_${j}_${k}`);
        b.parent(d3, d2).parent(d3, d2s);
        const d3s = add(`DS${i}_${j}_${k}`);
        b.partner(d3, d3s);
        for (let l = 0; l < 2; l++) {
          const d4 = add(`D${i}_${j}_${k}_${l}`);
          b.parent(d4, d3).parent(d4, d3s);
        }
      }
    }
  }

  return { indexes: b.build(), focal, personCount: count };
}

// ─────────────────────────────────────────────────────────────────────
// V5.1 fixtures — spouse-bearing descendant / focal / cousin shapes.
//
// Every SNAPSHOTTED fixture above this line has no spouse roles and
// (apart from `cycle`) no downward edges from the focal, which is why
// the V5.1 placement change leaves those goldens byte-identical. That
// claim is about the goldens only — `largeSyntheticTree` is NOT in the
// registry and has spouses everywhere, and its layout did change
// substantially under V5.1 (dead space −46%, drop-bends 908→240,
// misalignment mean −35%, 338 ms → 126 ms, overlaps still zero).
//
// The fixtures below are the ones that exercise the change: each
// reproduces one of the production screenshot cases traced in the V5.1
// plan, or closes a coverage gap that mutation testing proved real.
//
// Naming convention inside these fixtures: `F` is the focal, `FS` its
// spouse, `D*` blood descendants, `S*` married-in spouses, `K*`/`G*`
// grandchildren/great-grandchildren.
//
// PARITY NOTE (why some fixtures center exactly and others land 65 px
// off): a unit centers exactly when (firstChildRootCenter +
// lastChildRootCenter) / 130 is EVEN. An all-leaf child strip always
// satisfies that (root centers are leftX + 130 + 260i), so Cases A/B/C
// are exact; only a NESTED child unit can make the sum odd, which is
// what `nestedOddParityStrip` exists to prove.
// ─────────────────────────────────────────────────────────────────────

// Case A — a descendant couple whose midpoint sat half a slot off its
// children. Focal F + spouse FS have one child D; D + spouse DS have
// two children K1, K2. Pre-V5.1 `placeDescendantOf` centered the BLOOD
// CARD over the children and Step 7 then appended each spouse to the
// right, moving both couple midpoints +130 px off their kids' trunk.
export function descendantWithSpouse(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("FS").add("D").add("DS").add("K1").add("K2")
    .partner("F", "FS")
    .partner("D", "DS")
    .parent("D", "F").parent("D", "FS")
    .parent("K1", "D").parent("K1", "DS")
    .parent("K2", "D").parent("K2", "DS")
    .build();
  return { indexes: ix, focal: "F" };
}

// Case B — two adjacent descendant families. Focal F + spouse FS have
// two children D1 and D2, each married with two children of their own.
// Pre-V5.1, D2's spouse insertion shifted D1's whole family sideways
// (they share a row) while their children stayed put, so BOTH couples
// ended up off their trunks — the "+1.5 slots, children flush against
// the neighbour family" screenshot.
export function twoAdjacentDescendantFamilies(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("FS")
    .add("D1").add("S1").add("D2").add("S2")
    .add("K1a").add("K1b").add("K2a").add("K2b")
    .partner("F", "FS")
    .partner("D1", "S1")
    .partner("D2", "S2")
    .parent("D1", "F").parent("D1", "FS")
    .parent("D2", "F").parent("D2", "FS")
    .parent("K1a", "D1").parent("K1a", "S1")
    .parent("K1b", "D1").parent("K1b", "S1")
    .parent("K2a", "D2").parent("K2a", "S2")
    .parent("K2b", "D2").parent("K2b", "S2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Case C — a second marriage. D has two spouses, SA (alphabetically
// first) and SB; only the SA marriage has children. Pre-V5.1 Step 7
// put SA on the right of D and then inserted SB on the LEFT, pushing
// everything left of D outward — the "children block's left edge sits
// on the drop line" screenshot.
//
// Asserts V5.1's member order [SB, D, SA] (= [s2…sk, blood, s1]) and,
// because the kids share a single parents-set, exact centering.
export function secondMarriage(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("F").add("D").add("SA").add("SB").add("K1").add("K2")
    .partner("D", "SA")
    .partner("D", "SB")
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "SA")
    .parent("K2", "D").parent("K2", "SA")
    .build();
  return { indexes: ix, focal: "F" };
}

// k=3 marriages — pins the member order [SB, SC, D, SA] and the
// (j−k−1)·130 trunk offsets, which are otherwise untested (production
// data has them, no other fixture does). Excluded from the couple-
// atomicity test: with three spouses the outer one structurally cannot
// sit adjacent to the blood card, exactly as today's placeSpouses
// output does not either.
export function thirdMarriage(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("F").add("D").add("SA").add("SB").add("SC").add("K1").add("K2")
    .partner("D", "SA")
    .partner("D", "SB")
    .partner("D", "SC")
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "SA")
    .parent("K2", "D").parent("K2", "SA")
    .build();
  return { indexes: ix, focal: "F" };
}

// Case D — a cousin whose spouse lands in a PAV-SOLVED ancestor row.
// GUnc is an ancestor-sibling at gen −2; his child Cous is a cousin at
// gen −1, i.e. the same row as focal's parents Dad+Mom. Pre-V5.1 the
// cousin subtree was placed at Step 6 and then Step 7 inserted CousS
// next to Cous, shifting every card beyond it — including the solved,
// snapped Dad+Mom couple — by 260 px. That is the cross-canvas blue
// bus in the screenshots.
//
// GUnc is MARRIED (to GUncS, Cous's other parent) for two reasons.
// First, it reproduces the second half of the Case D defect: `buildRow`
// absorbs the great-uncle's spouse to his right, so the real couple
// midpoint is `uncleCenter + 130`, while legacy anchored the cousin
// subtree on `uncleCenter` alone (placement-shared.ts:370) — a
// systematic 130 px bus offset on every married uncle. Second, it makes
// the symmetric spot genuinely free: the couple's trunk sits a slot
// further left, so the cousin unit clears focal's parents instead of
// colliding with them. `cousinDodgePx` is asserted to be 0, which is
// what makes the strict-improvement enrolment sound — a dodge-bound
// block cannot center, so it could tie V4 and the strict `<` would be
// asserting nothing.
export function cousinSpouseInAncestorRow(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("Dad").add("Mom")
    .add("GP1").add("GP2")
    .add("GGP1").add("GGP2")
    .add("GUnc").add("GUncS").add("Cous").add("CousS")
    .partner("Dad", "Mom")
    .partner("GP1", "GP2")
    .partner("GGP1", "GGP2")
    .partner("GUnc", "GUncS")
    .partner("Cous", "CousS")
    .parent("F", "Dad").parent("F", "Mom")
    .parent("Dad", "GP1").parent("Dad", "GP2")
    .parent("GP1", "GGP1").parent("GP1", "GGP2")
    .parent("GUnc", "GGP1").parent("GUnc", "GGP2")
    .parent("Cous", "GUnc").parent("Cous", "GUncS")
    .build();
  return { indexes: ix, focal: "F" };
}

// Focal-row Case B — focal with THREE siblings, the alphabetically
// first of which is married. Three siblings means ⌊3/2⌋ = 1 goes to
// the LEFT of the focal group, so S1's variable-width unit exercises
// the left walk's "decrement by THIS unit's width, then place" order.
// With ≤2 siblings the split can leave the left walk untested and a
// decrement-order bug invisible.
export function focalSiblingWithSpouse(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("S1").add("S1sp").add("S2").add("S3")
    .add("P1").add("P2")
    .partner("P1", "P2")
    .partner("S1", "S1sp")
    .parent("F", "P1").parent("F", "P2")
    .parent("S1", "P1").parent("S1", "P2")
    .parent("S2", "P1").parent("S2", "P2")
    .parent("S3", "P1").parent("S3", "P2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Intermarriage — the spouse of one descendant is the blood descendant
// of another. F's children are D1 and D2; D1's partner is D2's child
// K2. Classification precedence (blood beats spouse) keeps K2 a
// descendant, so it must be placed exactly once, by its own blood
// path. Guards the union-view absorption check and the degenerate-
// child handling; enrolled in the resolveCollisions canary because a
// double placement shows up there as an overlap.
export function intermarriage(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("F").add("D1").add("D2").add("K2")
    .partner("D1", "K2")
    .parent("D1", "F")
    .parent("D2", "F")
    .parent("K2", "D2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Nested odd-parity strip — the one shape that legitimately lands 65 px
// off. D's child strip is [K1 (leaf), K2 (a unit with two children of
// its own)]; K2's root center sits at 520 while K1's sits at 130, and
// (130 + 520) / 130 = 5 is ODD, so the exact target falls between two
// grid points and the always-snap-130 policy rounds it. The residual is
// bounded by SNAP_TOL, never zero — this fixture is what stops the
// centering invariant from being quietly over-claimed.
export function nestedOddParityStrip(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("D").add("DS")
    .add("K1").add("K2")
    .add("G1").add("G2")
    .partner("D", "DS")
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "DS")
    .parent("K2", "D").parent("K2", "DS")
    .parent("G1", "K2")
    .parent("G2", "K2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Adversarial Step-7 leftover — the ONE shape the fallback still owns.
// Sp is married to BOTH Ch (focal's sibling, gen 0) and Anc (focal's
// parent, gen −1), with the Ch edge recorded first. Layering's
// peripheral-spouse pass takes `partnerGens[0]` (layering.ts:69-77,
// first partner wins), so Sp lands at gen 0 while its role is
// spouse(of=Anc) — classification runs Anc before Ch, so Anc claims it.
// buildRow's `gen(spouse) === g` filter then refuses to absorb Sp into
// the gen −1 row, and no descendant / focal-sibling / cousin unit owns
// it either. `placeSpouses` legitimately places it, so the diag canary
// must report exactly ["Sp"] here and [] everywhere else — an empty
// list on this fixture would mean the canary can't detect anything.
//
// `Mo` and `Unc` are the second half of the instrument. Anc already has
// a placed partner (Mo) to its right, so the fallback picks the LEFT
// side and shifts everything left of Anc — which is Unc, a card the
// ancestor row had already solved and snapped. That damage is invisible
// to a key-set diff (the key is unchanged, only its x moved), so this
// is the fixture that proves `fallbackShifts` actually observes it
// rather than always reporting zero.
export function crossGenSpouseFallback(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("Anc").add("Mo").add("Ch").add("Sp")
    .add("GG").add("Unc")
    .partner("Ch", "Sp")
    .partner("Anc", "Sp")
    .partner("Anc", "Mo")
    .parent("F", "Anc").parent("F", "Mo")
    .parent("Ch", "Anc").parent("Ch", "Mo")
    .parent("Anc", "GG")
    .parent("Unc", "GG")
    .build();
  return { indexes: ix, focal: "F" };
}

// The left-bound reclaim, in the shape that actually needs it. Focal
// F + spouse FS have two children: A (a leaf) and B (married to BS,
// with one child C). B's unit is 2 slots wide but its child strip is
// only 1 slot, so exact centering puts B's left edge 130 px LEFT of
// where the flush cursor left it — on top of A, which is already
// placed. Only the reclaim's whole-subtree translation prevents that.
//
// This exists because the obvious two-family fixture does NOT exercise
// it: there every unit lands exactly on its cursor, so the deficit is
// never positive. A couple with one child in a non-first sibling slot
// is the single most common shape in real genealogy data, and deleting
// the reclaim left the entire suite green until this landed.
export function wideCoupleAfterLeafSibling(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("FS").add("A").add("B").add("BS").add("C")
    .partner("F", "FS")
    .partner("B", "BS")
    .parent("A", "F").parent("A", "FS")
    .parent("B", "F").parent("B", "FS")
    .parent("C", "B").parent("C", "BS")
    .build();
  return { indexes: ix, focal: "F" };
}

// Children by BOTH marriages — the shape the weighted mean exists for,
// and the first fixture in the suite to have one. D has children by SA
// (three) and by SB (one), so the unit has TWO trunks 260 px apart and
// one degree of freedom: it cannot satisfy both, and lands at the
// child-count-weighted mean, leaning toward the larger family.
//
// `secondMarriage` / `thirdMarriage` do not cover this — despite the
// names, every child there is by one spouse, so `groupChildrenByFamily`
// only ever returns a single group. Until this fixture existed, the
// group comparator and the vote weighting were both unreachable.
//
// SB is registered as a partner BEFORE SA on purpose: role order then
// yields [SB, SA], so the member order is only [SB, D, SA] if
// `buildSpousesByOf` actually sorts. Without the sort it silently
// mirrors to [SA, D, SB].
export function childrenByTwoMarriages(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("D").add("SA").add("SB")
    .add("K1").add("K2").add("K3").add("K4")
    .partner("D", "SB")
    .partner("D", "SA")
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "SA")
    .parent("K2", "D").parent("K2", "SA")
    .parent("K3", "D").parent("K3", "SA")
    .parent("K4", "D").parent("K4", "SB")
    .build();
  return { indexes: ix, focal: "F" };
}

// The Opa Tjeerd shape (see .claude/plans/this-email-my-grandpa-dapper-clarke.md):
// D married SA first (1973), had K1+K2 with her; SA's marriage ended
// only by not being recorded as ended (widowed, not divorced —
// `endDate` stays unset, exactly like a real widowed grandparent). D
// later married SB (2004) and had K3 with her.
//
// SA sorts AFTER SB alphabetically-by-id, so the pre-Change-C ascending
// id sort would have put SB left / SA right — the OPPOSITE of what the
// dates demand. If chronological ordering regresses to the id-based
// fallback, this fixture is the one that catches it (childrenByTwoMarriages
// only proves the sort RUNS, not that it reads dates).
//
// Both couples are adjacent + same row + share a placed child, so this
// is also the canonical trunk-riser fixture: D-SA and D-SB should each
// get their own riser off their own couple line.
export function twoMarriagesWithDates(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("D").add("SA").add("SB")
    .add("K1").add("K2").add("K3")
    .partner("D", "SB")
    .partner("D", "SA")
    .marriage("D", "SA", { date: "1973-10-23" })
    .marriage("D", "SB", { date: "2004-06-12" })
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "SA")
    .parent("K2", "D").parent("K2", "SA")
    .parent("K3", "D").parent("K3", "SB")
    .build();
  return { indexes: ix, focal: "F" };
}

// Same shape as `twoMarriagesWithDates`, but with the marriage dates
// removed entirely — ordering can only come from the eldest-shared-
// child-birth fallback in marriage-order.ts. K1 (SA's child) is born
// well before K3 (SB's child), so SA must still land left of SB.
export function twoMarriagesChildBirthFallback(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("D").add("SA").add("SB")
    .add("K1").add("K2").add("K3")
    .partner("D", "SB")
    .partner("D", "SA")
    .birth("K1", "1976").birth("K2", "1979").birth("K3", "2004")
    .parent("D", "F")
    .parent("K1", "D").parent("K1", "SA")
    .parent("K2", "D").parent("K2", "SA")
    .parent("K3", "D").parent("K3", "SB")
    .build();
  return { indexes: ix, focal: "F" };
}

// An ancestor with TWO spouses, one of them childless — an ordinary
// second marriage, not adversarial data. M is focal's parent; Zco
// co-parents focal's half-sibling; Aspouse is M's other, childless
// spouse and sorts first.
//
// `buildRow.makeUnit` used to append every spouse to the right of the
// core, which wedged the childless Aspouse between M and Zco: the real
// couple ended up 520 px apart and Half's trunk was drawn from a card
// two slots away. The registry had no ancestor-with-two-spouses shape,
// so the couple-atomicity suite never saw it.
export function ancestorSecondMarriage(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("M").add("Aspouse").add("Zco").add("Half")
    .partner("M", "Aspouse")
    .partner("M", "Zco")
    .parent("F", "M")
    .parent("Half", "M").parent("Half", "Zco")
    .build();
  return { indexes: ix, focal: "F" };
}

// A cousin strip whose scaffold center lands on the 65 grid, so the
// cousin translation `dx` is off-grid (−845) before snapping. U is
// married so the strip clears the focal row entirely and the collision
// dodge does NOT bind — which matters, because the dodge happens to
// re-grid dx whenever it fires, and would have hidden a missing snap.
// Without `snapDeltaToGrid` here, this whole subtree renders half a
// slot off the grid and breaks edge-routing's trunk/drop arithmetic.
export function cousinOddParityStrip(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("Dad").add("Mom").add("GP1").add("GP2")
    .add("U").add("US").add("C1").add("C2").add("G1").add("G2")
    .partner("Dad", "Mom")
    .partner("GP1", "GP2")
    .partner("U", "US")
    .parent("F", "Dad").parent("F", "Mom")
    .parent("Dad", "GP1").parent("Dad", "GP2")
    .parent("U", "GP1").parent("U", "GP2")
    .parent("C1", "U").parent("C2", "U")
    .parent("G1", "C2").parent("G2", "C2")
    .build();
  return { indexes: ix, focal: "F" };
}

// Pedigree collapse — the ONLY shape that makes a child degenerate.
// D2 is both F's child and D1's child, so D1's recursion places D2
// before F's loop reaches it. That is the branch legacy handled by
// teleporting the sibling cursor to the far-away card and corrupting
// the parent midpoint through it; V5.1 excludes the child from the
// centering vote AND leaves the cursor alone, which is what keeps D3
// packed after D1's subtree instead of on top of it.
//
// Adversarial by nature: D1 and D2 are one generation apart in the data
// but the same generation from the focal, so SOME overlap is
// unavoidable — V4 produces the same overlap AND puts three cards off
// the 130 grid (−195 / −65 / 65). V5.1 at least stays on the grid.
// Excluded from the pipeline group for the same reason as `cycle`: the
// resolveCollisions pass is the designed net for corrupt shapes, so the
// canary that asserts it is a no-op cannot apply.
export function collapsedSiblingBranch(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("D1").add("D2").add("D3").add("E")
    .parent("D1", "F").parent("D2", "F").parent("D3", "F")
    .parent("D2", "D1")
    .parent("E", "D1")
    .build();
  return { indexes: ix, focal: "F" };
}

// ── Corrupt / re-entrant shapes, NOT in the registry ────────────────
// These three have their own dedicated tests. They are kept out of the
// registry because each is either corrupt data or produces a layout
// whose whole point is one specific assertion — enrolling them in the
// snapshot and metrics suites would add noise, not coverage.

// Self-partner edge: A is recorded as their own partner. `buildRow`'s
// couple filter used to match A against itself, producing the "couple"
// [A, A] — one id in two slots. `writeRow`'s second write overwrites
// the first, so the unit keeps its full 3-slot width but leaves a
// permanent empty slot, pushing A's real spouse C a slot further out
// (A and C 520 px apart instead of adjacent).
//
// K deliberately has THREE parents: that is what makes C a `spouse`
// role rather than a third ancestor (classifyLineage assigns sides to
// only the first two parents), so C gets absorbed into A's unit and the
// phantom slot lands BETWEEN them where it is visible. With only two
// parents the hole falls on the outside edge and nothing moves.
export function selfPartnerEdge(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("K").add("A").add("B").add("C")
    .parent("K", "A").parent("K", "B").parent("K", "C")
    .partner("A", "C")
    .partner("A", "A")
    .build();
  return { indexes: ix, focal: "K" };
}

// A cousin subtree that re-enters territory Step 1 already committed.
// Z is BOTH the focal's grandchild (via D) and a cousin's child (via
// Cous), so Step 6's recursion reaches Z again — and, without the
// isPlaced guard, re-places it. Z's spouse ZS is correctly not
// re-absorbed, so the couple splits: the blood card walks off and the
// partner stays behind.
export function cousinSubtreeReentry(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("Dad").add("Mom").add("GP1").add("GP2")
    .add("Unc").add("Cous")
    .add("D").add("Ds").add("Z").add("ZS").add("ZK0").add("ZK1")
    .partner("Dad", "Mom").partner("GP1", "GP2")
    .partner("D", "Ds").partner("Z", "ZS")
    .parent("F", "Dad").parent("F", "Mom")
    .parent("Dad", "GP1").parent("Dad", "GP2")
    .parent("Unc", "GP1").parent("Unc", "GP2")
    .parent("Cous", "Unc")
    .parent("D", "F")
    .parent("Z", "D").parent("Z", "Ds").parent("Z", "Cous")
    .parent("ZK0", "Z").parent("ZK0", "ZS")
    .parent("ZK1", "Z").parent("ZK1", "ZS")
    .build();
  return { indexes: ix, focal: "F" };
}

// Two mirror-image cousin strips, one per side of the focal, each with
// an odd-parity child strip so the cousin translation lands on the 65
// grid and has to be snapped. The residuals must come out mirrored
// (−r / +r); plain Math.round ties toward +∞ and would send both the
// same way, leaning one block inward and its twin outward.
export function mirroredCousinStrips(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const b = builder()
    .add("F").add("Dad").add("Mom")
    .partner("Dad", "Mom")
    .parent("F", "Dad").parent("F", "Mom");
  for (const [side, gp1, gp2, unc, uncS, c1, c2, g1, g2] of [
    ["Dad", "LGP1", "LGP2", "UL", "ULS", "LC1", "LC2", "LG1", "LG2"],
    ["Mom", "RGP1", "RGP2", "UR", "URS", "RC1", "RC2", "RG1", "RG2"],
  ] as const) {
    b.add(gp1).add(gp2).add(unc).add(uncS).add(c1).add(c2).add(g1).add(g2)
      .partner(gp1, gp2).partner(unc, uncS)
      .parent(side, gp1).parent(side, gp2)
      .parent(unc, gp1).parent(unc, gp2)
      .parent(c1, unc).parent(c2, unc)
      .parent(g1, c2).parent(g2, c2);
  }
  return { indexes: b.build(), focal: "F" };
}

// Fixture 6 — 8 sibling families in one generation, 4 kids each.
// All parents at the same y. Pre-V6: every family's busY =
// (parentBottom + childTop) / 2, identical for all 8 → all buses overlap
// into one stripe. Post-V6: busY fans across distinct lanes (modulo
// claimLane bumps for hash collisions).
//
// Used by:
//   • bus-stripe-regression.test.ts (Section 4.1a): proves V6
//     lane-staggering eliminates the same-y x-overlapping-bus pair, and
//     proves V4 reference still produces it (control).
export function eightFamiliesOneGen(): { indexes: TreeIndexes; focal: string } {
  const b = builder();
  for (let i = 0; i < 8; i++) {
    b.add(`P${i}A`).add(`P${i}B`).partner(`P${i}A`, `P${i}B`);
  }
  for (let i = 0; i < 8; i++) {
    for (let k = 0; k < 4; k++) {
      const kid = `K${i}_${k}`;
      b.add(kid).parent(kid, `P${i}A`).parent(kid, `P${i}B`);
    }
  }
  return { indexes: b.build(), focal: "K0_0" };
}

// ─────────────────────────────────────────────────────────────────────
// Leftover-component packing fixtures.
//
// Every fixture above this block is fully connected to its focal, which
// is why leftover-component packing is a strict no-op on all of them
// (the freeze guard in component-packing.test.ts asserts exactly that,
// and it is what keeps their goldens frozen). The one pre-existing
// exception is `eightFamiliesOneGen`, which was ALREADY eight
// disconnected families — before packing, "everyone" mode showed 6 of
// its 48 people and no test noticed.
//
// The four fixtures below each isolate one way the focal-anchored
// classifier fails to reach someone. See component-packing.ts for why
// each of these is unreachable in the first place.
// ─────────────────────────────────────────────────────────────────────

// A focal family, a completely unrelated family, and one person with no
// relations at all. The plainest form of "everyone" incompleteness: two
// GEDCOM files imported into one tree, plus a stray card.
export function disconnectedBranches(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    // Focal family.
    .add("PA1").add("PA2").add("FA").add("SibA")
    .partner("PA1", "PA2")
    .parent("FA", "PA1").parent("FA", "PA2")
    .parent("SibA", "PA1").parent("SibA", "PA2")
    // Unrelated family — no marriage, no blood link to the above.
    .add("PB1").add("PB2").add("KB1").add("KB2")
    .partner("PB1", "PB2")
    .parent("KB1", "PB1").parent("KB1", "PB2")
    .parent("KB2", "PB1").parent("KB2", "PB2")
    // Nobody at all.
    .add("Lone")
    .build();
  return { indexes: ix, focal: "FA" };
}

// The focal's spouse's own family. `classifyLineage` makes exactly ONE
// spouse hop and never walks back UP from the spouse, so the spouse's
// parents, siblings and nieces/nephews are all invisible — on a real
// tree this is the single biggest source of missing people, because
// every married-in person drags a whole family behind them.
//
// Also the fixture for the deliberate long bus: SPP1+SPP2's family has
// one child in the main layout (SP) and one in the packed block (Sib).
export function inLawFamily(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("F").add("SP")
    .partner("F", "SP")
    .add("SPP1").add("SPP2")
    .partner("SPP1", "SPP2")
    .parent("SP", "SPP1").parent("SP", "SPP2")
    .add("Sib")
    .parent("Sib", "SPP1").parent("Sib", "SPP2")
    .add("Nep")
    .parent("Nep", "Sib")
    .build();
  return { indexes: ix, focal: "F" };
}

// A chain of marriages: M1–M2–M3–M4–M5. The classifier snapshots its
// role map before adding spouses, so it reaches M2 and stops. Packing
// reaches M3+M4 on its first pass and M5 on the second — this is the
// fixture that proves the residual re-split loop is load-bearing and
// not just defensive.
export function marriageChain(): { indexes: TreeIndexes; focal: string } {
  const ix = builder()
    .add("M1").add("M2").add("M3").add("M4").add("M5")
    .partner("M1", "M2")
    .partner("M2", "M3")
    .partner("M3", "M4")
    .partner("M4", "M5")
    .build();
  return { indexes: ix, focal: "M1" };
}

// A family whose two parents end up in different blocks: S is the
// focal's spouse (placed in the main layout), T is S's other partner
// (a spouse-of-a-spouse, so packed), and C is their shared child. The
// family (S, T) therefore straddles the gap — the case the
// `maxCoupleSpanX` guard in edge-routing exists for.
export function splitParentsAcrossBlocks(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("F").add("S").add("T").add("C")
    .partner("F", "S")
    .partner("S", "T")
    .parent("C", "S").parent("C", "T")
    .build();
  return { indexes: ix, focal: "F" };
}

// Julian's HZB import in miniature, and the shape shelf packing exists
// for: a tiny cone around the focal, and then two hundred small families
// that share no link with it or with each other. Laid out in a single
// strip these run ~260,000 px wide against a 600 px band — an aspect no
// window can fit, which is what made "Passend maken" in "iedereen" mode
// show a stripe of specks.
export function manyDisconnectedFamilies(): {
  indexes: TreeIndexes;
  focal: string;
  personCount: number;
  familyCount: number;
} {
  const b = builder()
    .add("PA1").add("PA2").add("FA")
    .partner("PA1", "PA2")
    .parent("FA", "PA1").parent("FA", "PA2");
  const familyCount = 200;
  for (let i = 0; i < familyCount; i++) {
    const p1 = `X${i}P1`;
    const p2 = `X${i}P2`;
    const c1 = `X${i}C1`;
    const c2 = `X${i}C2`;
    b.add(p1).add(p2).add(c1).add(c2)
      .partner(p1, p2)
      .parent(c1, p1).parent(c1, p2)
      .parent(c2, p1).parent(c2, p2);
  }
  return {
    indexes: b.build(),
    focal: "FA",
    personCount: 3 + familyCount * 4,
    familyCount,
  };
}

// Scale-only, like `manyDisconnectedFamilies` above: a tiny main family
// plus 1,010 disconnected couples (2,020 leftover people, 1,010
// single-pass components) — comfortably past the old flat `MAX_PASSES =
// 1000`. Exists to prove the pass cap is derived from `leftover.length`
// rather than a constant: with a flat 1000, components are queued
// largest-first, so by pass 1000 only couples remain and everything
// still on the stack gets diverted to the "no relations" grid — people
// with a real partner, rendered with no connecting line. Not enrolled
// in `FIXTURE_REGISTRY`; imported directly by the test that needs it.
export function manyDisconnectedCouplesPastPassCap(): {
  indexes: TreeIndexes;
  focal: string;
  personCount: number;
  coupleCount: number;
} {
  const b = builder()
    .add("PA1").add("PA2").add("FA")
    .partner("PA1", "PA2")
    .parent("FA", "PA1").parent("FA", "PA2");
  const coupleCount = 1010;
  for (let i = 0; i < coupleCount; i++) {
    const p1 = `Y${i}A`;
    const p2 = `Y${i}B`;
    b.add(p1).add(p2).partner(p1, p2);
  }
  return {
    indexes: b.build(),
    focal: "FA",
    personCount: 3 + coupleCount * 2,
    coupleCount,
  };
}

// `inLawFamily`'s shape (an in-law block that attaches to the main cone,
// extending two rows below SP's own row via Sib's child) PLUS enough
// free-standing families to push the strip past the shelving trigger
// (`SHELF_MIN_W`/`SHELF_TRIGGER_ASPECT` in component-packing.ts). Exists
// to prove two things at once: that a main-tied block is never swept
// onto a shelf just because OTHER, unrelated blocks needed one, and that
// the shelf's own vertical starting point clears a main-tied block that
// legitimately extends below the main layout's original bottom row.
export function inLawBesideManyFreeFamilies(): {
  indexes: TreeIndexes;
  focal: string;
  inLawIds: string[];
  familyCount: number;
} {
  const b = builder()
    .add("F").add("SP")
    .partner("F", "SP")
    .add("SPP1").add("SPP2")
    .partner("SPP1", "SPP2")
    .parent("SP", "SPP1").parent("SP", "SPP2")
    .add("Sib")
    .parent("Sib", "SPP1").parent("Sib", "SPP2")
    .add("Nep")
    .parent("Nep", "Sib")
    .add("GNep")
    .parent("GNep", "Nep");
  const familyCount = 24;
  for (let i = 0; i < familyCount; i++) {
    const p1 = `Y${i}P1`;
    const p2 = `Y${i}P2`;
    const c1 = `Y${i}C1`;
    const c2 = `Y${i}C2`;
    b.add(p1).add(p2).add(c1).add(c2)
      .partner(p1, p2)
      .parent(c1, p1).parent(c1, p2)
      .parent(c2, p1).parent(c2, p2);
  }
  return {
    indexes: b.build(),
    focal: "F",
    inLawIds: ["SPP1", "SPP2", "Sib", "Nep", "GNep"],
    familyCount,
  };
}

// The in-law MEGA block whose adjacency search fails — the real-tree
// shape behind the "oma's whole birth family floats 150k px away"
// report. SP (married to the focal) has a ~30-person birth family:
// parents, 8 siblings (5 married, each with 2 children), 2
// grandchildren. The focal's own generation is a dense 90-sibling
// "wall" (45 left + 45 right of F, each with a spouse), so
// `findNearestFreeDx` finds no gap anywhere near SP's column for a
// block that wide and it falls back to the far strip. 40 filler
// children of F+SP, each married to a spouse with a 4-person leftover
// in-law family, push the strip past `SHELF_MIN_W` and the 12:1 aspect
// trigger so `relocateSeamShelves` actually fires. Not enrolled in
// `FIXTURE_REGISTRY` (same precedent as
// `manyDisconnectedCouplesPastPassCap`); imported directly.
export function inLawMegaBlockDenseCone(): {
  indexes: TreeIndexes;
  focal: string;
  spouse: string;
  megaBlockIds: string[];
  fillerInLawIds: string[];
} {
  const b = builder()
    .add("F").add("SP").partner("F", "SP")
    .add("FP1").add("FP2").partner("FP1", "FP2")
    .parent("F", "FP1").parent("F", "FP2");

  // The dense wall around F's column.
  const WALL_HALF = 45;
  for (let i = 1; i <= WALL_HALF; i++) {
    const li = `A${String(i).padStart(4, "0")}`;
    const ri = `Z${String(i).padStart(4, "0")}`;
    for (const id of [li, ri]) {
      b.add(id).parent(id, "FP1").parent(id, "FP2");
      const sp = id + "Sp";
      b.add(sp).partner(id, sp);
    }
  }

  // SP's birth family — the mega block.
  const megaBlockIds: string[] = [];
  b.add("SPP1").add("SPP2").partner("SPP1", "SPP2");
  b.parent("SP", "SPP1").parent("SP", "SPP2");
  megaBlockIds.push("SPP1", "SPP2");
  for (let i = 1; i <= 8; i++) {
    const sib = `MSib${i}`;
    b.add(sib).parent(sib, "SPP1").parent(sib, "SPP2");
    megaBlockIds.push(sib);
    if (i <= 5) {
      const sp = `MSib${i}Sp`;
      b.add(sp).partner(sib, sp);
      megaBlockIds.push(sp);
      for (let j = 1; j <= 2; j++) {
        const nep = `MNep${i}_${j}`;
        b.add(nep).parent(nep, sib).parent(nep, sp);
        megaBlockIds.push(nep);
      }
    }
  }
  b.add("MGNep1").parent("MGNep1", "MNep1_1");
  b.add("MGNep2").parent("MGNep2", "MNep2_1");
  megaBlockIds.push("MGNep1", "MGNep2");

  // Filler: F+SP's children, each married into a small leftover family.
  const fillerInLawIds: string[] = [];
  for (let i = 1; i <= 40; i++) {
    const child = `FC${i}`;
    const spouse = `FCSp${i}`;
    b.add(child).parent(child, "F").parent(child, "SP");
    b.add(spouse).partner(child, spouse);
    const ipA = `IP${i}A`;
    const ipB = `IP${i}B`;
    const sib = `IPSib${i}`;
    const nep = `IPNep${i}`;
    b.add(ipA).add(ipB).partner(ipA, ipB);
    b.parent(spouse, ipA).parent(spouse, ipB);
    b.add(sib).parent(sib, ipA).parent(sib, ipB);
    b.add(nep).parent(nep, sib);
    fillerInLawIds.push(ipA, ipB, sib, nep);
  }

  return {
    indexes: b.build(),
    focal: "F",
    spouse: "SP",
    megaBlockIds,
    fillerInLawIds,
  };
}

// Two siblings, each married to a spouse whose OWN parents are leftover.
// The focal's two children sit adjacent in the main layout, so their
// spouses do too — which means the two in-law-parent blocks both want
// the same neighbourhood on the row above (one block's desired slot,
// computed from its spouse's x, lands inside or next to the other
// block's cards). Exists to exercise the occupied-desired-slot path in
// `findNearestFreeDx`: the second block committed must search off its
// naive target rather than either overlapping the first or giving up
// and jumping to the far strip.
export function twoInLawBlocksAdjacentSpouses(): {
  indexes: TreeIndexes;
  focal: string;
} {
  const ix = builder()
    .add("Foc").add("C1").add("C2")
    .parent("C1", "Foc").parent("C2", "Foc")
    .add("SP1").add("SP2")
    .partner("C1", "SP1")
    .partner("C2", "SP2")
    .add("SPP1A").add("SPP1B")
    .partner("SPP1A", "SPP1B")
    .parent("SP1", "SPP1A").parent("SP1", "SPP1B")
    .add("SPP2A").add("SPP2B")
    .partner("SPP2A", "SPP2B")
    .parent("SP2", "SPP2A").parent("SP2", "SPP2B")
    .build();
  return { indexes: ix, focal: "Foc" };
}

// ── Scale fixture with leftover ──────────────────────────────────────
// `largeSyntheticTree` plus everything the classifier cannot reach, in
// the proportions a real import produces: one unrelated clan, in-law
// parents behind a hundred married-in spouses, and a handful of people
// with no recorded relations. Used by the perf guard — the packing pass
// has to hold the same budget as the connected case.
export function largeMultiComponentTree(): {
  indexes: TreeIndexes;
  focal: string;
  personCount: number;
  /** People the focal-anchored classifier cannot reach. */
  leftoverCount: number;
} {
  const base = largeSyntheticTree();
  const ix = base.indexes;
  let count = base.personCount;
  let leftoverCount = 0;

  const add = (id: string): string => {
    ix.personById.set(id, person(id, id));
    count++;
    leftoverCount++;
    return id;
  };
  const parent = (child: string, p: string) => {
    push(ix.parentsOf, child, p);
    push(ix.childrenOf, p, child);
  };
  const partner = (a: string, b: string) => {
    push(ix.partnersOf, a, b);
    push(ix.partnersOf, b, a);
  };

  // (1) An unrelated clan, ~194 people over four generations.
  add("Z0A");
  add("Z0B");
  partner("Z0A", "Z0B");
  for (let i = 0; i < 6; i++) {
    const kid = add(`Z1_${i}`);
    parent(kid, "Z0A");
    parent(kid, "Z0B");
    const sp = add(`ZS1_${i}`);
    partner(kid, sp);
    for (let j = 0; j < 6; j++) {
      const g = add(`Z2_${i}_${j}`);
      parent(g, kid);
      parent(g, sp);
      const gsp = add(`ZS2_${i}_${j}`);
      partner(g, gsp);
      for (let k = 0; k < 3; k++) {
        const gg = add(`Z3_${i}_${j}_${k}`);
        parent(gg, g);
        parent(gg, gsp);
      }
    }
  }

  // (2) In-law parents behind 100 of the tree's married-in spouses.
  // Each pair is its own tiny component that attaches one row above an
  // already-placed person.
  for (let k = 2; k <= 200; k += 2) {
    const a = add(`IP${k}A`);
    const b = add(`IP${k}B`);
    partner(a, b);
    parent(`SS${k}`, a);
    parent(`SS${k}`, b);
  }

  // (3) People with no recorded relations — the trailing grid.
  for (let i = 0; i < 50; i++) add(`Lone${i}`);

  return {
    indexes: ix,
    focal: base.focal,
    personCount: count,
    leftoverCount,
  };
}

// ─────────────────────────────────────────────────────────────────────
// THE fixture registry (V5.1 M0a).
//
// Before this existed, every suite kept its own hand-written fixture
// list and they drifted: nine separate arrays, several of which had
// silently missed fixtures added years apart. Adding a fixture here now
// enrols it everywhere at once; opting one out of a specific suite is a
// documented `exclude` entry rather than an invisible omission.
//
// The two V4-ONLY lists (visual-zoom.test.ts, layout-lint.test.ts —
// both call placeV4 directly) stay hand-written on purpose: V4 is
// frozen legacy and must not gain coverage as a side effect of a V5
// fixture landing here.
// ─────────────────────────────────────────────────────────────────────

export type FixtureMake = () => { indexes: TreeIndexes; focal: string };

// Test groups a fixture can be excluded from.
//   snapshot     — layout-snapshot.test.ts golden blocks (v4 + v5)
//   pipeline     — pipeline-v5.test.ts lint / integer / collision canary
//                  / metrics-never-regress
//   grid         — placement-v5.test.ts half-slot grid alignment
//   atomicity    — placement-v5.test.ts couple atomicity
//   determinism  — placement-v5.test.ts repeat-run equality
//   render       — scripts/render-fixtures.ts
//   diagCanary   — placement-v5.test.ts Step-7 fallback canary
//   packingNoop  — component-packing.test.ts freeze guard: "everyone"
//                  mode leaves nothing for the packing pass to do, so
//                  this fixture's goldens can never move because of it
export type FixtureGroup =
  | "snapshot"
  | "pipeline"
  | "grid"
  | "atomicity"
  | "determinism"
  | "render"
  | "diagCanary"
  | "packingNoop";

export interface FixtureEntry {
  name: string;
  make: FixtureMake;
  /** group → reason it is excluded. Absent group = included. */
  exclude?: Partial<Record<FixtureGroup, string>>;
}

const CYCLE_EXCLUSION =
  "corrupted gen map stacks both cards on one slot under BOTH engines, " +
  "by design relying on the pipeline's resolveCollisions pass";

const PACKING_FIXTURE = "exists to exercise leftover-component packing";

export const FIXTURE_REGISTRY: FixtureEntry[] = [
  { name: "nuclearFamily", make: nuclearFamily },
  { name: "threeGenPedigree", make: threeGenPedigree },
  { name: "cousins", make: cousins },
  { name: "deepPedigree", make: deepPedigree },
  {
    name: "cycle",
    make: cycle,
    exclude: {
      pipeline: CYCLE_EXCLUSION,
      grid: CYCLE_EXCLUSION,
      atomicity: CYCLE_EXCLUSION,
      determinism: "covered by its own named test",
    },
  },
  { name: "childlessAncestorSibling", make: childlessAncestorSibling },
  { name: "focalWithTwoSiblings", make: focalWithTwoSiblings },
  { name: "widePaternalSide", make: widePaternalSide },
  { name: "orphanStackBetweenFamilies", make: orphanStackBetweenFamilies },
  {
    name: "eightFamiliesOneGen",
    make: eightFamiliesOneGen,
    exclude: {
      packingNoop:
        "eight genuinely disconnected families — this fixture always " +
        "had leftover, and before leftover-component packing 'everyone' " +
        "mode showed 6 of its 48 people",
    },
  },

  // ── V5.1 spouse-bearing shapes ────────────────────────────────────
  { name: "descendantWithSpouse", make: descendantWithSpouse },
  {
    name: "twoAdjacentDescendantFamilies",
    make: twoAdjacentDescendantFamilies,
  },
  { name: "secondMarriage", make: secondMarriage },
  {
    name: "thirdMarriage",
    make: thirdMarriage,
    exclude: {
      atomicity:
        "k=3: the outer spouse structurally cannot sit adjacent to the " +
        "blood card in a single row — same geometry as legacy placeSpouses",
    },
  },
  { name: "cousinSpouseInAncestorRow", make: cousinSpouseInAncestorRow },
  { name: "focalSiblingWithSpouse", make: focalSiblingWithSpouse },
  { name: "intermarriage", make: intermarriage },
  { name: "nestedOddParityStrip", make: nestedOddParityStrip },
  { name: "wideCoupleAfterLeafSibling", make: wideCoupleAfterLeafSibling },
  { name: "childrenByTwoMarriages", make: childrenByTwoMarriages },
  { name: "twoMarriagesWithDates", make: twoMarriagesWithDates },
  { name: "ancestorSecondMarriage", make: ancestorSecondMarriage },
  { name: "cousinOddParityStrip", make: cousinOddParityStrip },
  {
    name: "collapsedSiblingBranch",
    make: collapsedSiblingBranch,
    exclude: {
      pipeline:
        "pedigree collapse puts a person one gen apart in the data but the " +
        "same gen from the focal, so the row genuinely overlaps under BOTH " +
        "engines — resolveCollisions is the designed net, so the canary " +
        "asserting it is a no-op cannot apply (same reason as `cycle`)",
    },
  },
  {
    name: "crossGenSpouseFallback",
    make: crossGenSpouseFallback,
    exclude: {
      diagCanary:
        "this fixture IS the adversarial Step-7 leftover — it has its " +
        "own test asserting fallbackSpouseIds === ['Sp']",
    },
  },

  // ── Leftover-component packing shapes ─────────────────────────────
  // All four exist BECAUSE they have leftover, so all four opt out of
  // the packingNoop freeze guard. They stay enrolled everywhere else:
  // the packed blocks still have to land on the half-slot grid, keep
  // couples atomic, lint clean and render deterministically.
  {
    name: "disconnectedBranches",
    make: disconnectedBranches,
    exclude: { packingNoop: PACKING_FIXTURE },
  },
  {
    name: "inLawFamily",
    make: inLawFamily,
    exclude: { packingNoop: PACKING_FIXTURE },
  },
  {
    name: "marriageChain",
    make: marriageChain,
    exclude: { packingNoop: PACKING_FIXTURE },
  },
  {
    name: "splitParentsAcrossBlocks",
    make: splitParentsAcrossBlocks,
    exclude: { packingNoop: PACKING_FIXTURE },
  },
];

/** Registry entries enrolled in `group`, in registry order. */
export function fixturesFor(group: FixtureGroup): FixtureEntry[] {
  return FIXTURE_REGISTRY.filter((f) => f.exclude?.[group] === undefined);
}

/** `[name, make]` tuples for `group` — the shape the suites iterate. */
export function fixturePairsFor(
  group: FixtureGroup
): Array<[string, FixtureMake]> {
  return fixturesFor(group).map((f) => [f.name, f.make]);
}

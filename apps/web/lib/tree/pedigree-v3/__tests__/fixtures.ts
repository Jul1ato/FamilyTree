import type { TreeIndexes } from "../../indexes";
import type { TreePerson } from "../../types";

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
  build(): TreeIndexes;
}

function builder(): Builder {
  const personById = new Map<string, TreePerson>();
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
    const arr = m.get(k);
    if (arr) arr.push(v);
    else m.set(k, [v]);
  };
  return {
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
    build() {
      return {
        personById,
        parentsOf,
        childrenOf,
        partnersOf,
        partnerMarriage: new Map(),
      };
    },
  };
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

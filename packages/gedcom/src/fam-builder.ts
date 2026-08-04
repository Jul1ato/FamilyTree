// Edges → FAM records.
//
// This is the hairy half of export, so it lives alone and is tested alone.
// Our schema stores a flat edge list; GEDCOM stores families. Going back
// is not a bijection, and the places where it isn't are exactly where data
// gets silently dropped by naive exporters:
//
//   - a child with three parents (real, and common in unmerged research)
//   - a child whose parents were never recorded as partners
//   - a couple with no children and no marriage
//   - two people of the same sex, where 5.5.1 offers one HUSB and one WIFE
//
// Every one of those gets a deterministic, lossless shape here, and a
// warning so the export manifest can be honest about it.

import type { GedcomEdge, GedcomPerson, GedcomWarning } from "./types.js";

export interface BuiltFamily {
  /** Assigned by the serializer; stable given the same input. */
  xref: string;
  husb: string | null;
  wife: string | null;
  /** Spouses in slot-independent order, for sorting and lookups. */
  spouses: string[];
  children: string[];
  /** The partner/lives_with edge this family represents, if any. */
  edge: GedcomEdge | null;
}

export interface BuildFamiliesResult {
  families: BuiltFamily[];
  warnings: GedcomWarning[];
  /** person xref → FAMS xrefs (as spouse). */
  fams: Map<string, string[]>;
  /** person xref → FAMC xrefs (as child). */
  famc: Map<string, string[]>;
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

/**
 * Assign HUSB/WIFE slots. 5.5.1 has exactly one of each, so a same-sex or
 * unknown-sex couple cannot be represented faithfully. Rather than drop a
 * spouse, we fill both slots in a deterministic order (sorted xref) and
 * warn — every reader still sees both people and their relationship.
 */
function assignSlots(
  spouses: string[],
  genderOf: (xref: string) => string,
  warnings: GedcomWarning[]
): { husb: string | null; wife: string | null } {
  if (spouses.length === 0) return { husb: null, wife: null };
  if (spouses.length === 1) {
    const only = spouses[0];
    return genderOf(only) === "V" ? { husb: null, wife: only } : { husb: only, wife: null };
  }

  const [a, b] = [...spouses].sort();
  const ga = genderOf(a);
  const gb = genderOf(b);

  if (ga === "M" && gb === "V") return { husb: a, wife: b };
  if (ga === "V" && gb === "M") return { husb: b, wife: a };

  warnings.push({
    code: "same_sex_slot_assignment",
    params: { p1: a, p2: b, gender1: ga, gender2: gb },
  });
  return { husb: a, wife: b };
}

export function buildFamilies(
  persons: GedcomPerson[],
  edges: GedcomEdge[]
): BuildFamiliesResult {
  const warnings: GedcomWarning[] = [];
  const genderByXref = new Map(persons.map((p) => [p.xref, p.gender as string]));
  const genderOf = (x: string) => genderByXref.get(x) ?? "X";
  const known = new Set(persons.map((p) => p.xref));

  // ── 1. one family per partner/lives_with edge ──
  const byPair = new Map<string, BuiltFamily>();
  const families: BuiltFamily[] = [];

  const partnerEdges = edges
    .filter((e) => e.kind === "partner" || e.kind === "lives_with")
    .filter((e) => known.has(e.p1) && known.has(e.p2));

  for (const e of partnerEdges) {
    const key = pairKey(e.p1, e.p2);
    if (byPair.has(key)) continue; // the unique index makes this unreachable in practice
    const spouses = [e.p1, e.p2];
    const { husb, wife } = assignSlots(spouses, genderOf, warnings);
    const fam: BuiltFamily = { xref: "", husb, wife, spouses, children: [], edge: e };
    byPair.set(key, fam);
    families.push(fam);
  }

  // ── 2. group children by their exact parent set ──
  const parentsByChild = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind !== "parent_child") continue;
    if (!known.has(e.p1) || !known.has(e.p2)) continue;
    const list = parentsByChild.get(e.p1) ?? [];
    if (!list.includes(e.p2)) list.push(e.p2);
    parentsByChild.set(e.p1, list);
  }

  /** Find or create the family for a given spouse set. */
  const familyForSpouses = (spouses: string[]): BuiltFamily => {
    if (spouses.length === 2) {
      const key = pairKey(spouses[0], spouses[1]);
      const existing = byPair.get(key);
      if (existing) return existing;
      const { husb, wife } = assignSlots(spouses, genderOf, warnings);
      const fam: BuiltFamily = { xref: "", husb, wife, spouses, children: [], edge: null };
      byPair.set(key, fam);
      families.push(fam);
      return fam;
    }
    // Single parent: keyed on the lone parent so siblings share one FAM.
    const key = `solo|${spouses[0]}`;
    const existing = byPair.get(key);
    if (existing) return existing;
    const { husb, wife } = assignSlots(spouses, genderOf, warnings);
    const fam: BuiltFamily = { xref: "", husb, wife, spouses, children: [], edge: null };
    byPair.set(key, fam);
    families.push(fam);
    return fam;
  };

  // Sorted for determinism: the same tree always produces the same file.
  const childXrefs = Array.from(parentsByChild.keys()).sort();

  for (const kid of childXrefs) {
    const parents = [...(parentsByChild.get(kid) ?? [])].sort();

    if (parents.length === 0) continue;

    if (parents.length <= 2) {
      familyForSpouses(parents).children.push(kid);
      continue;
    }

    // ── >2 parents ──
    //
    // Preserved exactly, never trimmed (the schema deliberately allows it —
    // 0001's note on the >2-parents quirk). Parents who are partners with
    // each other share a family; the rest get one single-parent family
    // each. The child ends up with a FAMC into every one of them, which is
    // legal 5.5.1 and loses no edge.
    const used = new Set<string>();
    for (let i = 0; i < parents.length; i++) {
      for (let j = i + 1; j < parents.length; j++) {
        if (used.has(parents[i]) || used.has(parents[j])) continue;
        if (!byPair.has(pairKey(parents[i], parents[j]))) continue;
        familyForSpouses([parents[i], parents[j]]).children.push(kid);
        used.add(parents[i]);
        used.add(parents[j]);
      }
    }
    for (const p of parents) {
      if (used.has(p)) continue;
      familyForSpouses([p]).children.push(kid);
    }
    warnings.push({ code: "extra_parents", params: { xref: kid, count: parents.length } });
  }

  // ── 3. deterministic ordering and xref assignment ──
  //
  // Sorted by the sorted member xrefs, so the FAM numbering depends only
  // on the tree's content — never on row order, insert order, or the
  // iteration order of a hash map.
  const sortKey = (f: BuiltFamily) =>
    [...f.spouses].sort().join("|") + "#" + [...f.children].sort().join("|");
  families.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
  families.forEach((f, i) => {
    f.xref = `@F${i + 1}@`;
    f.children.sort();
  });

  const fams = new Map<string, string[]>();
  const famc = new Map<string, string[]>();
  for (const f of families) {
    for (const s of f.spouses) {
      const list = fams.get(s) ?? [];
      list.push(f.xref);
      fams.set(s, list);
    }
    for (const c of f.children) {
      const list = famc.get(c) ?? [];
      list.push(f.xref);
      famc.set(c, list);
    }
  }

  return { families, warnings, fams, famc };
}

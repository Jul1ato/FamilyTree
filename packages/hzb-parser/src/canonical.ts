import { ParseResult, Person } from "./domain.js";

// Canonical compact JSON shape, mirroring crmn111/FamilyTreePOC so the
// web visualizer can consume our output directly. Field names are
// single-letter to keep the snapshot file small (1.3 MB range).
//
//   p: Person[]  — { i, n, g, bp?, dp?, a? }
//   r: Relation[] — [p1, p2, type]

export interface CanonicalPerson {
  i: number;
  n: string;
  g: string; // "M" | "V" | ""
  bp?: string;
  dp?: string;
  a?: string; // "J" | "N"
}

export interface Canonical {
  p: CanonicalPerson[];
  r: Array<[number, number, number]>;
}

export function toCanonical(result: ParseResult): Canonical {
  const p: CanonicalPerson[] = result.persons.map((person) => {
    const c: CanonicalPerson = {
      i: person.id,
      n: person.name,
      g: person.gender,
    };
    if (person.birthPlace) c.bp = person.birthPlace;
    if (person.deathPlace) c.dp = person.deathPlace;
    if (person.alive) c.a = person.alive;
    return c;
  });

  const r: Canonical["r"] = [];
  for (const rel of result.relations) {
    const t = typeof rel.type === "number" ? rel.type : 0;
    if (t === 0) continue; // skip "other" in the canonical snapshot
    r.push([rel.person1, rel.person2, t]);
  }

  return { p, r };
}

// Unused but exported so consumers can import the Person type alongside.
export type { Person };

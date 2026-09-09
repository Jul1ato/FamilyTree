import type { TreePerson, TreeRelation } from "@/lib/tree/types";
import { yearOf } from "../match";
/** Transparent priority, not identity confidence or a calibrated chance of success. */
export function discoveryPriority(
  persons: TreePerson[],
  relations: TreeRelation[],
  researched: Set<string>,
  homeId: string | null,
) {
  const direct = new Set(homeId ? [homeId] : []);
  for (let n = 0; n < 20; n++) {
    const before = direct.size;
    for (const r of relations)
      if (r[2] === 3 && direct.has(r[0])) direct.add(r[1]);
    if (before === direct.size) break;
  }
  return persons
    .filter(
      (p) =>
        p.alive === false &&
        !p.hidden &&
        !p.isPlaceholder &&
        !researched.has(p.id),
    )
    .flatMap((p) => {
      const birth = yearOf(p.birth),
        death = yearOf(p.death);
      if (
        (birth === null || birth < 1750 || birth > 1899) &&
        (death === null || death < 1800 || death > 1899)
      )
        return [];
      const parents = relations.filter(
        (r) => r[2] === 3 && r[0] === p.id,
      ).length;
      const reasons: string[] = [];
      let score = 0;
      if (direct.has(p.id)) {
        score += 8;
        reasons.push("direct_ancestor");
      }
      if (parents < 2) {
        score += (2 - parents) * 4;
        reasons.push("missing_parents");
      }
      if (p.firstName && p.surname) {
        score += 2;
        reasons.push("named_person");
      }
      if (p.birthPlace || p.deathPlace) {
        score += 2;
        reasons.push("known_place");
      }
      reasons.push("nineteenth_century_search");
      return [{ personId: p.id, score, reasons }];
    })
    .sort((a, b) => b.score - a.score || a.personId.localeCompare(b.personId));
}

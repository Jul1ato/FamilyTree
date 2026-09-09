import { normalizeExtractedRecord } from "../../extraction";
import { extractionToPlan } from "../../to-plan";
import { evidenceFrom } from "../../research/evidence";
import { reconstructBranch, originKey } from "../reconstruct";
import { emptyBranchSelections } from "../contracts";
import type { TreePerson } from "@/lib/tree/types";
export const anchor = "aaaaaaaa-0000-4000-8000-000000000001";
export const person = {
  id: anchor,
  name: "Jan Example",
  firstName: "Jan",
  surname: "Example",
  birth: "1850-01-01",
  death: null,
  birthPlace: "Delft",
  deathPlace: null,
  alive: false,
  hidden: false,
  gender: "M",
  isPlaceholder: false,
  updatedAt: "2026-01-01T00:00:00Z",
  middleName: "",
  nickname: "",
  notes: null,
  avatarPath: null,
  birthRaw: null,
  deathRaw: null,
} satisfies TreePerson;
export function evidence(
  n: number,
  year = "1850-01-01",
  parent = "Maria Example",
) {
  const id = `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const record = normalizeExtractedRecord({
    recordType: "birth",
    recordDateRaw: "1850-01-01",
    archiveOrSource: "Archive",
    registrationNumber: `book1/page${n}`,
    persons: [
      {
        ref: "p1",
        role: "child",
        name: "Jan Example",
        firstName: "Jan",
        surname: "Example",
        birthDateRaw: year,
        confidence: "high",
      },
      {
        ref: "p2",
        role: "mother",
        name: parent,
        firstName: "Maria",
        surname: "Example",
        birthDateRaw: "1820-01-01",
        confidence: "high",
      },
    ],
    relationships: [
      { kind: "parent_child", person1Ref: "p1", person2Ref: "p2" },
    ],
  });
  const plan = extractionToPlan({
    record,
    persons: [person],
    provenance: {
      kind: "provider",
      provider: "openarch",
      externalId: `abc:${id}`,
      url: "https://www.openarchieven.nl/abc",
    },
  });
  return evidenceFrom(
    id,
    {
      key: `openarch:abc:${id}`,
      provider: "openarch",
      externalId: `abc:${id}`,
      title: `Record ${n}`,
      eventType: "birth",
      dateRaw: "1850-01-01",
      place: "Delft",
      url: "https://www.openarchieven.nl/abc",
      snippet: "",
      record: null,
      archive: "abc",
      origin: "index",
      locator: `page${n}`,
    },
    plan,
  );
}
export function selected() {
  const p = reconstructBranch([evidence(1), evidence(2)], anchor),
    s = emptyBranchSelections(p);
  for (const i of p.identities)
    s.identities[i.id] = {
      ...s.identities[i.id],
      decision: i.name === "Jan Example" ? "match" : "create",
      personId: i.name === "Jan Example" ? anchor : null,
      confirmed: true,
    };
  s.relations = p.relations.map((r) => r.id);
  return { p, s };
}

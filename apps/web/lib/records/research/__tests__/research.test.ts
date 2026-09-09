import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchQuery, Assessment, emptyState } from "../contracts";
import { searchRecordsPage } from "../../providers/openarch-client";
import { searchArchive } from "../search";
import {
  evidenceFrom,
  retrieveCandidates,
  validateAssessment,
  familyHypotheses,
} from "../evidence";
import { extractionToPlan } from "../../to-plan";
import { normalizeExtractedRecord } from "../../extraction";
import { approvalPayload, ApprovalInput } from "../approval";
import { researchHtml } from "../export";
import type { TreePerson } from "@/lib/tree/types";
import type { SearchHit, Investigation } from "../contracts";

const id = "11111111-1111-4111-8111-111111111111";
const record = normalizeExtractedRecord({
  recordType: "birth",
  recordDateRaw: "1850-01-02",
  placeText: "Delft",
  persons: [
    {
      ref: "p1",
      name: "Jan Meijer",
      firstName: "Jan",
      surname: "Meijer",
      gender: "M",
      birthDateRaw: "1850",
      confidence: "high",
    },
  ],
  relationships: [],
});
const person = {
  id,
  name: "Jan Meijer",
  firstName: "Jan",
  middleName: "",
  surname: "Meijer",
  nickname: "",
  gender: "M",
  birth: "1861",
  death: "1930",
  birthPlace: "Delft",
  deathPlace: null,
  alive: false,
  isPlaceholder: false,
  updatedAt: "2026-01-01T00:00:00Z",
  notes: null,
  avatarPath: null,
  birthRaw: null,
  deathRaw: null,
} satisfies TreePerson;
const hit: SearchHit = {
  key: "openarch:abc",
  provider: "openarch",
  externalId: "abc",
  title: "Record",
  dateRaw: "1850",
  place: "Delft",
  eventType: "birth",
  url: "https://example.test/1",
  snippet: "",
  record: null,
  archive: "Archive",
  origin: "index",
  locator: "register 1",
};
const plan = extractionToPlan({
  record,
  persons: [person],
  provenance: {
    kind: "provider",
    provider: "openarch",
    externalId: "abc",
    url: hit.url,
  },
});
const evidence = evidenceFrom(id, hit, plan);
afterEach(() => vi.unstubAllGlobals());

describe("retrieval contract", () => {
  it("passes documented filters and retrieves a later page", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          response: {
            number_found: 100,
            docs: [
              {
                archive_code: "abc",
                identifier: "12345678",
                eventplace: "Delft",
              },
            ],
          },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const page = await searchRecordsPage({
      name: "Jan",
      numberShow: 20,
      start: 40,
      eventPlace: "Delft",
      archiveCode: "abc",
      sourceType: "BS Geboorte",
      relationType: "Kind",
      sort: -4,
    });
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.searchParams.get("start")).toBe("40");
    expect(url.searchParams.get("eventplace")).toBe("Delft");
    expect(url.searchParams.get("relationtype")).toBe("Kind");
    expect(page.docs[0].place).toBe("Delft");
    expect(page.next).toBe(41);
  });
  it("does not turn an outage or API error envelope into no matches", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response('{"error_code":1}', { status: 200 })),
    );
    await expect(
      searchRecordsPage({ name: "Jan", numberShow: 10 }),
    ).rejects.toThrow("archive_unavailable");
  });
  it("retains a continuation when malformed rows could not be displayed", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response('{"response":{"number_found":50,"docs":[{},{}]}}'),
        ),
    );
    const result = await searchRecordsPage({
      name: "Jan",
      numberShow: 2,
      start: 10,
    });
    expect(result.docs).toEqual([]);
    expect(result.next).toBe(12);
  });
  it("escapes full-text markup and preserves page provenance", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            response: {
              number_found: 21,
              docs: [
                {
                  id: "page-1",
                  uri: "javascript:alert(1)",
                  page: "8",
                  snippets: ["<em>Jan</em> <script>bad</script>"],
                  source_archive: { name: "Archive" },
                },
              ],
            },
          }),
        ),
      ),
    );
    const result = await searchArchive(
      SearchQuery.parse({ text: '"Jan"', mode: "fulltext" }),
      ["openarch"],
    );
    expect(result.hits[0].snippet).not.toContain("<");
    expect(result.hits[0].url).toBe("");
    expect(result.hits[0].locator).toContain("8");
  });
  it("enforces provider settings before external calls", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      searchArchive(SearchQuery.parse({ text: "Jan" }), []),
    ).rejects.toThrow("provider_disabled");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects reversed year ranges", () =>
    expect(
      SearchQuery.safeParse({ text: "Jan", yearFrom: 1900, yearTo: 1800 })
        .success,
    ).toBe(false));
});
describe("evidence and matching", () => {
  it("keeps a contradictory-date candidate available for correction research", () =>
    expect(retrieveCandidates(record.persons[0], [person])[0].person.id).toBe(
      id,
    ));
  it("does not invent confidence when no evidence exists", () => {
    expect(Assessment.safeParse({ status: "supported" }).success).toBe(false);
    const a = Assessment.parse({
      mentionRef: "p1",
      candidateId: id,
      status: "possible",
      evidenceIds: [],
      conflicts: [],
      explanation: "Maybe",
      alternatives: [],
      nextQuestion: "",
    });
    expect(() => validateAssessment(a, evidence, new Set([id]))).toThrow(
      "missing_evidence",
    );
  });
  it("rejects fabricated evidence and candidate references", () => {
    const a = Assessment.parse({
      mentionRef: "p1",
      candidateId: id,
      status: "possible",
      evidenceIds: ["invented"],
      conflicts: [],
      explanation: "Maybe",
      alternatives: [],
      nextQuestion: "",
    });
    expect(() => validateAssessment(a, evidence, new Set([id]))).toThrow(
      "unknown_evidence",
    );
    expect(() =>
      validateAssessment(
        { ...a, evidenceIds: [evidence.claims[0].id] },
        evidence,
        new Set(),
      ),
    ).toThrow("unknown_candidate");
  });
  it("preserves original values and uncertain readings", () => {
    expect(evidence.claims).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: `${id}:record:recordDateRaw`, original: "1850-01-02" }),
      expect.objectContaining({ id: `${id}:record:placeText`, original: "Delft" }),
    ]));
    expect(
      evidence.claims.find((c) => c.field === "birthDateRaw")?.original,
    ).toBe("1850");
    expect(evidence.plan?.record).toEqual(record);
  });
  it("includes none-of-these in family alternatives", () => {
    const a = Assessment.parse({
      mentionRef: "p1",
      candidateId: id,
      status: "possible",
      evidenceIds: [evidence.claims[0].id],
      conflicts: [],
      explanation: "Maybe",
      alternatives: [],
      nextQuestion: "",
    });
    const alternatives = familyHypotheses(evidence, [a], []);
    expect(alternatives.some((h) => h.assignments.p1 === null)).toBe(true);
  });
  it("does not silently accept same-year but different-day dates", () => {
    const p = extractionToPlan({
      record: normalizeExtractedRecord({
        ...record,
        persons: [{ ...record.persons[0], birthDateRaw: "02-03-1850" }],
      }),
      persons: [{ ...person, birth: "1850-03-01" }],
      provenance: plan.provenance,
    });
    expect(
      p.persons[0].candidates[0].conflicts.some(
        (c) => c.field === "birthDateRaw",
      ),
    ).toBe(true);
  });
});
describe("approval and export", () => {
  it("requires selected dependencies and a citation", () => {
    const p = {
      ...plan,
      persons: [{ ...plan.persons[0], fieldUpdates: { name: "Jan" } }],
      relations: [
        {
          kind: "parent_child",
          person1Ref: "p1",
          person2Ref: "p2",
          note: "",
          marriageDateRaw: "",
          marriagePlace: "",
        },
      ],
    };
    const base = {
      plan: p,
      selections: {
        persons: { p1: { decision: { kind: "create" }, overwrite: [] } },
        relations: [0],
        events: [],
        source: { title: "Archive", citation: "Reference", url: "" },
      },
    };
    const parsed = ApprovalInput.parse(base);
    expect(() => approvalPayload(parsed)).toThrow("invalid_dependency");
    expect(
      ApprovalInput.safeParse({
        ...base,
        selections: { ...base.selections, source: null },
      }).success,
    ).toBe(false);
  });
  it("escapes untrusted record HTML and omits unsafe links", () => {
    const i = {
      id,
      title: "<script>alert(1)</script>",
      state: { ...emptyState(), notes: '<img src=x onerror="bad">' },
    } as Investigation;
    const html = researchHtml(i, [
      { ...evidence, hit: { ...hit, url: "javascript:bad" } },
    ]);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("&lt;script&gt;");
  });
});

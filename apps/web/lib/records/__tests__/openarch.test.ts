import { describe, expect, it, vi, beforeEach } from "vitest";

// The client is mocked so `search`/`hydrate` are tested against a fixed
// response rather than a network call — openarch-client.test.ts already
// covers the parsers against live fixtures, and a2a.test.ts covers the
// mapper. What matters here is the provider's own logic: configured() is
// unconditional, a null result never throws, and client-side filtering
// does what the (verified-dead) server-side params used to promise.

const searchRecords = vi.fn();
const showRecord = vi.fn();

vi.mock("../providers/openarch-client", async () => {
  const actual = await vi.importActual<typeof import("../providers/openarch-client")>(
    "../providers/openarch-client"
  );
  return {
    ...actual,
    searchRecords: (...args: unknown[]) => searchRecords(...args),
    showRecord: (...args: unknown[]) => showRecord(...args),
  };
});

const { openarchProvider } = await import("../providers/openarch");

const BASE_QUERY = {
  surname: "de Vries",
  firstName: "Jan",
  yearFrom: null,
  yearTo: null,
  place: "",
  eventType: "any" as const,
};

function doc(over: Partial<Parameters<typeof searchRecords>[0]> = {}) {
  return {
    archiveCode: "frl",
    identifier: "0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
    archive: "AlleFriezen",
    personName: "Jan de Vries",
    eventType: "Geboorte",
    eventDateRaw: "11-08-1880",
    place: "Achtkarspelen",
    sourceType: "BS Geboorte",
    url: "https://www.openarchieven.nl/frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
    ...over,
  };
}

beforeEach(() => {
  searchRecords.mockReset();
  showRecord.mockReset();
});

describe("openarchProvider.configured", () => {
  it("is always true — no key exists in this API", () => {
    expect(openarchProvider.configured()).toBe(true);
  });
});

describe("openarchProvider.search", () => {
  it("returns nothing for an empty query rather than fetching a whole village", async () => {
    const hits = await openarchProvider.search({ ...BASE_QUERY, surname: "", firstName: "" });
    expect(hits).toEqual([]);
    expect(searchRecords).not.toHaveBeenCalled();
  });

  it("comes back with record: null — hydrate is a separate step", async () => {
    searchRecords.mockResolvedValue([doc()]);
    const [hit] = await openarchProvider.search(BASE_QUERY);
    expect(hit.record).toBeNull();
    expect(hit.externalId).toBe("frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47");
    expect(hit.provider).toBe("openarch");
  });

  it("filters by event type in code — the server param is a documented no-op", async () => {
    searchRecords.mockResolvedValue([
      doc({ eventType: "Geboorte" }),
      doc({ eventType: "Overlijden", identifier: "b37bf8fe-0f45-452b-b7f9-445896660f89" }),
    ]);
    const hits = await openarchProvider.search({ ...BASE_QUERY, eventType: "death" });
    expect(hits).toHaveLength(1);
    expect(hits[0].eventType).toBe("Overlijden");
  });

  it("filters by place substring", async () => {
    searchRecords.mockResolvedValue([
      doc({ place: "Achtkarspelen" }),
      doc({ place: "Rotterdam", identifier: "24770fdd-0073-405e-b329-39a0b12d3d4e" }),
    ]);
    const hits = await openarchProvider.search({ ...BASE_QUERY, place: "achtkarspelen" });
    expect(hits).toHaveLength(1);
    expect(hits[0].place).toBe("Achtkarspelen");
  });

  it("filters by year window, reading it out of the rendered date", async () => {
    searchRecords.mockResolvedValue([
      doc({ eventDateRaw: "11-08-1880" }),
      doc({ eventDateRaw: "01-01-1955", identifier: "24770fdd-0073-405e-b329-39a0b12d3d4e" }),
    ]);
    const hits = await openarchProvider.search({ ...BASE_QUERY, yearFrom: 1870, yearTo: 1890 });
    expect(hits).toHaveLength(1);
    expect(hits[0].dateRaw).toBe("11-08-1880");
  });

  it("de-duplicates by external id", async () => {
    searchRecords.mockResolvedValue([doc(), doc()]);
    const hits = await openarchProvider.search(BASE_QUERY);
    expect(hits).toHaveLength(1);
  });
});

describe("openarchProvider.hydrate", () => {
  it("returns null for a hit with no parseable id", async () => {
    const result = await openarchProvider.hydrate!({
      provider: "openarch",
      externalId: "",
      title: "",
      eventType: "",
      dateRaw: "",
      place: "",
      url: "",
      snippet: "",
      record: null,
    });
    expect(result).toBeNull();
    expect(showRecord).not.toHaveBeenCalled();
  });

  it("returns null when show.json fails rather than throwing", async () => {
    showRecord.mockResolvedValue(null);
    const result = await openarchProvider.hydrate!({
      provider: "openarch",
      externalId: "frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
      title: "",
      eventType: "",
      dateRaw: "",
      place: "",
      url: "",
      snippet: "",
      record: null,
    });
    expect(result).toBeNull();
  });

  it("maps a live show.json body into a record plus its scan", async () => {
    const birthFixture = (await import("./fixtures/openarch-show-birth.json")).default;
    showRecord.mockResolvedValue(birthFixture);
    const result = await openarchProvider.hydrate!({
      provider: "openarch",
      externalId: "frl:0cd78bdf-1c0b-21ec-2628-bd30ddc44b47",
      title: "",
      eventType: "",
      dateRaw: "",
      place: "",
      url: "",
      snippet: "",
      record: null,
    });
    expect(result?.record.recordType).toBe("birth");
    expect(result?.archiveScan?.viewerUrl).toContain("allefriezen.nl");
    expect(showRecord).toHaveBeenCalledWith(
      { archiveCode: "frl", identifier: "0cd78bdf-1c0b-21ec-2628-bd30ddc44b47" },
      6000
    );
  });
});

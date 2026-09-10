import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ show: vi.fn(), recall: vi.fn(), map: vi.fn() }));
vi.mock("../providers/openarch-client", () => ({ parseRecordUri: (id: string) => id === "invalid" ? null : { archiveCode: "x", identifier: id }, showRecord: mocks.show }));
vi.mock("../hydrate-cache", () => ({ recallHydrated: mocks.recall }));
vi.mock("../providers/a2a", () => ({ a2aToExtractedRecord: mocks.map }));
vi.mock("@/lib/logger", () => ({ default: { info: vi.fn() } }));
import { resolveHydration } from "../resolve-hydration";
beforeEach(() => { vi.clearAllMocks(); mocks.recall.mockResolvedValue(null); mocks.map.mockReturnValue({ record: { recordType: "birth" }, archiveScan: null }); });
afterEach(() => vi.useRealTimers());
describe("review hydration", () => {
  it("does not retry invalid or missing records", async () => {
    expect(await resolveHydration("invalid")).toEqual({ error: "record_invalid" });
    expect(mocks.show).not.toHaveBeenCalled();
    mocks.show.mockImplementation(async (_ref, _ms, fail) => { fail({ kind: "http", code: "404" }); return null; });
    expect(await resolveHydration("missing")).toEqual({ error: "not_found" });
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });
  it("uses cache without another archive request", async () => {
    mocks.recall.mockResolvedValue({ record: {}, archiveScan: null });
    expect(await resolveHydration("cached")).toHaveProperty("cached", true);
    expect(mocks.show).not.toHaveBeenCalled();
  });
  it("coalesces concurrent requests", async () => {
    let release!: (body: object) => void;
    mocks.show.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const first = resolveHydration("same"), second = resolveHydration("SAME");
    expect(first).toBe(second);
    await Promise.resolve(); release({});
    await first;
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });
  it("retries transient failures within eight seconds total", async () => {
    vi.useFakeTimers();
    mocks.show.mockImplementation((_ref, ms, fail) => new Promise(resolve => setTimeout(() => { fail({ kind: "network", code: "AbortError" }); resolve(null); }, ms)));
    const request = resolveHydration("slow");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await request).toEqual({ error: "provider_unavailable" });
    expect(mocks.show.mock.calls.map(c => c[1])).toEqual([4000, 3300]);
  });
  it("does not retry an unmappable document", async () => {
    mocks.show.mockResolvedValue({}); mocks.map.mockReturnValue(null);
    expect(await resolveHydration("malformed")).toEqual({ error: "record_invalid" });
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });
});

import { describe, it, expect, vi } from "vitest";
const log = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/logger", () => ({ default: log }));
import { insightStage } from "../telemetry";

describe("Insights telemetry", () => {
  it("records duration without logging results", async () => {
    const result = { name: "Private person" };
    expect(await insightStage("payload", async () => result)).toBe(result);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "payload",
        durationMs: expect.any(Number),
        outcome: "ok",
      }),
      "Insights stage",
    );
    expect(JSON.stringify(log.info.mock.calls)).not.toContain("Private person");
  });
  it("preserves failures and logs database codes without messages or details", async () => {
    const error = {
      code: "57014",
      message: "Private person",
      details: "Private notes",
    };
    await expect(
      insightStage("events", () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(log.error).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stage: "events",
        code: "57014",
        outcome: "error",
      }),
      "Insights stage failed",
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("Private");
  });
});

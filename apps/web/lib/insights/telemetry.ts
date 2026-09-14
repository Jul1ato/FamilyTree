import "server-only";
import logger from "@/lib/logger";
import { AsyncLocalStorage } from "node:async_hooks";
const timings = new AsyncLocalStorage<
  Array<{ stage: string; duration: number }>
>();
export function withInsightTimings(work: () => Promise<Response>) {
  return timings.run([], async () => {
    const response = await work();
    response.headers.set(
      "Server-Timing",
      (timings.getStore() ?? [])
        .map((x) => `${x.stage};dur=${x.duration.toFixed(1)}`)
        .join(","),
    );
    return response;
  });
}

type Stage =
  | "authorization"
  | "payload"
  | "events"
  | "eventRelations"
  | "computation"
  | "ai";

/** Log only timings and allowlisted codes, never error messages or family data. */
export async function insightStage<T>(
  stage: Stage,
  work: () => T | Promise<T>,
): Promise<T> {
  const started = performance.now();
  try {
    const result = await work();
    timings.getStore()?.push({ stage, duration: performance.now() - started });
    logger.info(
      {
        feature: "insights",
        stage,
        durationMs: Math.round(performance.now() - started),
        outcome: "ok",
      },
      "Insights stage",
    );
    return result;
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    const status =
      error && typeof error === "object" && "status" in error
        ? error.status
        : undefined;
    logger.error(
      {
        feature: "insights",
        stage,
        durationMs: Math.round(performance.now() - started),
        outcome: "error",
        code:
          typeof code === "string" &&
          /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)
            ? code
            : undefined,
        status: typeof status === "number" ? status : undefined,
      },
      "Insights stage failed",
    );
    throw error;
  }
}

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { skewRetryFetch } from "../skew-retry-fetch";

// The wrapper's contract: transparent for everything except a 401 whose
// body says the token was issued in the future — that one gets retried
// (the skew window closes by itself), and an ordinary 401 must come
// back with its body untouched and unconsumed.

const realFetch = global.fetch;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  global.fetch = realFetch;
  vi.useRealTimers();
});

const respond = (status: number, body: string) =>
  new Response(body, { status });

test("passes non-401 responses through untouched", async () => {
  const mock = vi.fn().mockResolvedValue(respond(200, "[]"));
  global.fetch = mock as typeof fetch;
  const res = await skewRetryFetch("https://x/rest/v1/memberships");
  expect(res.status).toBe(200);
  expect(mock).toHaveBeenCalledTimes(1);
});

test("returns an ordinary 401 unretried, body still readable", async () => {
  const mock = vi
    .fn()
    .mockResolvedValue(respond(401, '{"message":"JWT expired"}'));
  global.fetch = mock as typeof fetch;
  const res = await skewRetryFetch("https://x/rest/v1/memberships");
  expect(res.status).toBe(401);
  expect(mock).toHaveBeenCalledTimes(1);
  // The verdict was read off a clone; the caller's copy is intact.
  expect(await res.json()).toEqual({ message: "JWT expired" });
});

test("retries the skew 401 until it clears", async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(respond(401, '{"message":"JWT issued at future"}'))
    .mockResolvedValueOnce(respond(200, "[]"));
  global.fetch = mock as typeof fetch;
  const p = skewRetryFetch("https://x/rest/v1/memberships");
  await vi.runAllTimersAsync();
  const res = await p;
  expect(res.status).toBe(200);
  expect(mock).toHaveBeenCalledTimes(2);
});

test("gives up after the retry budget and returns the last 401", async () => {
  const mock = vi
    .fn()
    .mockResolvedValue(respond(401, '{"message":"JWT issued at future"}'));
  global.fetch = mock as typeof fetch;
  const p = skewRetryFetch("https://x/rest/v1/memberships");
  await vi.runAllTimersAsync();
  const res = await p;
  expect(res.status).toBe(401);
  expect(mock).toHaveBeenCalledTimes(3); // initial + 2 retries
});

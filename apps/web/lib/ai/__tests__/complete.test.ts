import { describe, test, expect, vi, beforeEach } from "vitest";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";

// The fallback boundary: Anthropic first, OpenAI only on an AVAILABILITY
// failure, never on a refusal. Both provider clients are mocked so this
// runs with no API key and no network.

const { anthropicCreate, openaiCreate, openaiConfiguredMock, anthropicConfiguredMock } =
  vi.hoisted(() => ({
    anthropicCreate: vi.fn(),
    openaiCreate: vi.fn(),
    openaiConfiguredMock: vi.fn(() => true),
    anthropicConfiguredMock: vi.fn(() => true),
  }));

vi.mock("../client", () => ({
  AI_MODEL: "test-model",
  AI_BETAS: ["test-beta"],
  anthropicConfigured: anthropicConfiguredMock,
  getAnthropic: () => ({ beta: { messages: { create: anthropicCreate } } }),
}));

vi.mock("../openai", () => ({
  getOpenAI: () => ({ chat: { completions: { create: openaiCreate } } }),
  openaiConfigured: openaiConfiguredMock,
  openaiModel: () => "gpt-test",
}));

const { complete, isAvailabilityError, isAccountRejectedError, fallbackReason } =
  await import("../complete");

function anthropicReply(text: string, stop: string = "end_turn") {
  return {
    stop_reason: stop,
    content: [{ type: "text", text }],
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 1,
      cache_creation_input_tokens: 2,
    },
  };
}

function openaiReply(text: string | null, refusal: string | null = null) {
  return {
    choices: [{ message: { content: text, refusal } }],
    usage: { prompt_tokens: 7, completion_tokens: 3 },
  };
}

const BASE_REQ = {
  system: "You are a test.",
  messages: [{ role: "user" as const, content: "hello" }],
  maxTokens: 100,
};

beforeEach(() => {
  anthropicCreate.mockReset();
  openaiCreate.mockReset();
  openaiConfiguredMock.mockReset();
  openaiConfiguredMock.mockReturnValue(true);
  anthropicConfiguredMock.mockReset();
  anthropicConfiguredMock.mockReturnValue(true);
});

describe("isAvailabilityError", () => {
  test("a connection error is an availability error", () => {
    expect(isAvailabilityError(new APIConnectionError({ message: "down" }))).toBe(true);
  });

  test("429 and 5xx are availability errors", () => {
    expect(isAvailabilityError(new APIError(429, {}, "rate limited", new Headers()))).toBe(
      true
    );
    expect(isAvailabilityError(new APIError(529, {}, "overloaded", new Headers()))).toBe(
      true
    );
    expect(isAvailabilityError(new APIError(500, {}, "server error", new Headers()))).toBe(
      true
    );
  });

  test("400/401/403/404 are not availability errors", () => {
    for (const status of [400, 401, 403, 404]) {
      expect(isAvailabilityError(new APIError(status, {}, "bad", new Headers()))).toBe(
        false
      );
    }
  });

  test("a plain error is not an availability error", () => {
    expect(isAvailabilityError(new Error("something else"))).toBe(false);
  });
});

// The SDK derives `.message` from the response BODY, so an error has to
// be built with a realistic body to behave like a real one — passing a
// message string with an empty body just yields "400 {}".
function apiError(status: number, providerMessage: string) {
  return new APIError(
    status,
    { type: "error", error: { type: "invalid_request_error", message: providerMessage } },
    undefined,
    new Headers()
  );
}

describe("isAccountRejectedError", () => {
  // The one that actually took the AI surface down: Anthropic answers a
  // disabled organization with a 400, not a 401.
  test("a disabled organization is an account rejection", () => {
    const err = apiError(400, "This organization has been disabled.");
    expect(isAccountRejectedError(err)).toBe(true);
    expect(fallbackReason(err)).toBe("account");
  });

  test("credit and billing 400s are account rejections", () => {
    for (const message of [
      "Your credit balance is too low to access the API",
      "You exceeded your current quota, please check your plan and billing details",
    ]) {
      expect(isAccountRejectedError(apiError(400, message))).toBe(true);
    }
  });

  test("401 and 403 are account rejections", () => {
    expect(
      isAccountRejectedError(new APIError(401, {}, "invalid x-api-key", new Headers()))
    ).toBe(true);
    expect(
      isAccountRejectedError(new APIError(403, {}, "forbidden", new Headers()))
    ).toBe(true);
  });

  // The distinction that keeps this from masking our own bugs.
  test("a 400 about the request itself is NOT an account rejection", () => {
    const err = apiError(400, "max_tokens: must be greater than 0");
    expect(isAccountRejectedError(err)).toBe(false);
    expect(fallbackReason(err)).toBeNull();
  });

  test("an availability error is classified as availability, not account", () => {
    expect(fallbackReason(new APIError(529, {}, "overloaded", new Headers()))).toBe(
      "availability"
    );
  });
});

describe("complete — Anthropic path", () => {
  test("returns the text and provider on success", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("hi there"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result).toMatchObject({
      provider: "anthropic",
      refusal: false,
      text: "hi there",
      usage: { input: 10, output: 5, cacheRead: 1, cacheWrite: 2 },
    });
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  test("a refusal is returned as-is and OpenAI is never consulted", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("", "refusal"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result.refusal).toBe(true);
    expect(result.provider).toBe("anthropic");
    expect(result.text).toBe("");
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  test("jsonSchema becomes output_config.format", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("{}"));
    const schema = { type: "object", properties: {} };
    await complete({ ...BASE_REQ, jsonSchema: schema }, "test-site");
    expect(anthropicCreate.mock.calls[0][0].output_config.format).toEqual({
      type: "json_schema",
      schema,
    });
  });

  test("cacheSystem wraps system in a cached content block", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("ok"));
    await complete({ ...BASE_REQ, cacheSystem: true }, "test-site");
    expect(anthropicCreate.mock.calls[0][0].system).toEqual([
      { type: "text", text: BASE_REQ.system, cache_control: { type: "ephemeral" } },
    ]);
  });

  test("an image block maps to a base64 source", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("ok"));
    await complete(
      {
        ...BASE_REQ,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", mediaType: "image/png", base64: "AAAA" },
              { type: "text", text: "what is this?" },
            ],
          },
        ],
      },
      "test-site"
    );
    expect(anthropicCreate.mock.calls[0][0].messages[0].content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
      { type: "text", text: "what is this?" },
    ]);
  });

  // A 400 that is genuinely about the request is our bug, not the
  // provider's: OpenAI would fail on it too, so falling back would only
  // hide it behind a second, confusing error.
  test("a malformed-request error propagates without touching OpenAI", async () => {
    anthropicCreate.mockRejectedValue(apiError(400, "max_tokens: must be greater than 0"));
    await expect(complete(BASE_REQ, "test-site")).rejects.toThrow();
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  // A revoked key, by contrast, is exactly what the backup is for.
  test("a revoked key (401) falls back instead of propagating", async () => {
    anthropicCreate.mockRejectedValue(apiError(401, "invalid x-api-key"));
    openaiCreate.mockResolvedValue(openaiReply("still answered"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result.provider).toBe("openai");
  });
});

describe("complete — OpenAI fallback", () => {
  test("an availability failure retries once on OpenAI", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply("from openai"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result).toMatchObject({
      provider: "openai",
      refusal: false,
      text: "from openai",
      usage: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0 },
    });
  });

  test("a 429 also triggers the fallback", async () => {
    anthropicCreate.mockRejectedValue(new APIError(429, {}, "rate limited", new Headers()));
    openaiCreate.mockResolvedValue(openaiReply("from openai"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result.provider).toBe("openai");
  });

  test("OpenAI's own refusal is returned as-is", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply(null, "cannot help with that"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result).toMatchObject({
      provider: "openai",
      refusal: true,
      text: "",
      usage: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0 },
    });
  });

  test("jsonSchema becomes a strict:false response_format on OpenAI", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply("{}"));
    const schema = { type: "object", properties: {} };
    await complete({ ...BASE_REQ, jsonSchema: schema }, "test-site");
    expect(openaiCreate.mock.calls[0][0].response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "response", schema, strict: false },
    });
  });

  test("an image block maps to a data: URI on OpenAI", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply("ok"));
    await complete(
      {
        ...BASE_REQ,
        messages: [
          {
            role: "user",
            content: [{ type: "image", mediaType: "image/jpeg", base64: "ZZZZ" }],
          },
        ],
      },
      "test-site"
    );
    expect(openaiCreate.mock.calls[0][0].messages[1].content).toEqual([
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,ZZZZ" } },
    ]);
  });

  test("no OPENAI_API_KEY means no fallback — the original error propagates", async () => {
    openaiConfiguredMock.mockReturnValue(false);
    const original = new APIConnectionError({ message: "down" });
    anthropicCreate.mockRejectedValue(original);
    await expect(complete(BASE_REQ, "test-site")).rejects.toBe(original);
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  test("both providers failing rejects", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockRejectedValue(new Error("openai also down"));
    await expect(complete(BASE_REQ, "test-site")).rejects.toThrow("openai also down");
  });

  // Julian's actual situation: a dead Anthropic org, an OpenAI key added
  // so the app runs on that instead.
  test("a disabled anthropic organization falls back rather than throwing", async () => {
    anthropicCreate.mockRejectedValue(apiError(400, "This organization has been disabled."));
    openaiCreate.mockResolvedValue(openaiReply("answered anyway"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result.provider).toBe("openai");
    expect(result.text).toBe("answered anyway");
  });
});

describe("complete — OpenAI as the only provider", () => {
  test("skips anthropic entirely when no anthropic key is set", async () => {
    anthropicConfiguredMock.mockReturnValue(false);
    openaiCreate.mockResolvedValue(openaiReply("straight to openai"));

    const result = await complete(BASE_REQ, "test-site");

    expect(result.provider).toBe("openai");
    expect(result.text).toBe("straight to openai");
    // The point of the skip: no guaranteed-failing round trip per call.
    expect(anthropicCreate).not.toHaveBeenCalled();
  });

  test("with neither provider configured it still tries anthropic, which reports the missing key", async () => {
    anthropicConfiguredMock.mockReturnValue(false);
    openaiConfiguredMock.mockReturnValue(false);
    anthropicCreate.mockRejectedValue(new Error("ANTHROPIC_API_KEY is not set"));
    await expect(complete(BASE_REQ, "test-site")).rejects.toThrow(
      "ANTHROPIC_API_KEY is not set"
    );
  });
});

// Both SDKs default to a 10-minute timeout with two retries, which is
// fine for a cron and far too patient for a route a reviewer is waiting
// on — one slow call could eat a whole maxDuration before the fallback
// provider was ever tried. Call sites that answer a waiting user pass a
// ceiling; everyone else keeps the defaults.
describe("complete — per-request timeout and retries", () => {
  test("they are passed to the Anthropic call as request options", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("ok"));

    await complete({ ...BASE_REQ, timeoutMs: 20_000, maxRetries: 1 }, "test-site");

    expect(anthropicCreate.mock.calls[0][1]).toEqual({
      timeout: 20_000,
      maxRetries: 1,
    });
  });

  test("they survive the fallback and reach the OpenAI call too", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply("from openai"));

    await complete({ ...BASE_REQ, timeoutMs: 20_000, maxRetries: 1 }, "test-site");

    expect(openaiCreate.mock.calls[0][1]).toEqual({
      timeout: 20_000,
      maxRetries: 1,
    });
  });

  test("omitting them sends no options at all, so the SDK defaults stand", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("ok"));
    await complete(BASE_REQ, "test-site");
    expect(anthropicCreate.mock.calls[0][1]).toEqual({});
  });

  test("one of the two can be set on its own", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("ok"));
    await complete({ ...BASE_REQ, timeoutMs: 5_000 }, "test-site");
    expect(anthropicCreate.mock.calls[0][1]).toEqual({ timeout: 5_000 });
  });
});

describe("budgeted model routing", () => {
  test("omits server-selected fallbacks when disabled by the caller", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("done"));
    await complete({ ...BASE_REQ, serverFallback: false }, "records");
    const sent = anthropicCreate.mock.calls[0][0];
    expect(sent).not.toHaveProperty("fallbacks");
    expect(sent).not.toHaveProperty("betas");
  });
  test("uses the priced OpenAI snapshot for a failed primary attempt", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "timeout" }));
    openaiCreate.mockResolvedValue(openaiReply("done"));
    await complete({ ...BASE_REQ, openaiModel: "gpt-5.1-2025-11-13", maxRetries: 0 }, "records");
    expect(openaiCreate).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-5.1-2025-11-13" }), expect.objectContaining({ maxRetries: 0 }));
  });
});

 test("requests strict structured output only when the caller opts in", async () => {
  anthropicConfiguredMock.mockReturnValue(false);
  openaiCreate.mockResolvedValue(openaiReply("{}"));
  await complete({ ...BASE_REQ, strictSchema: true, jsonSchema: { type: "object", properties: {}, required: [], additionalProperties: false } }, "records");
  expect(openaiCreate.mock.calls[0][0].response_format.json_schema.strict).toBe(true);
 });

describe("per-attempt accounting lifecycle", () => {
  test("settles primary before reserving fallback, including rejected attempts", async () => {
    const order: string[] = [];
    anthropicCreate.mockRejectedValue(apiError(403,"disabled"));
    openaiCreate.mockImplementation(async()=>{order.push("openai-call");return openaiReply("done");});
    const lifecycle = {
      before: vi.fn(async(provider:string)=>{order.push(`reserve-${provider}`);return provider;}),
      after: vi.fn(async(id:string, _result: unknown)=>{order.push(`settle-${id}`);}),
    };
    await complete(BASE_REQ,"test",lifecycle);
    expect(order).toEqual(["reserve-anthropic","settle-anthropic","reserve-openai","openai-call","settle-openai"]);
    expect(lifecycle.after.mock.calls[0][1]).toBeNull();
  });
  test("accounting failure cannot trigger a paid fallback",async()=>{
    anthropicCreate.mockResolvedValue(anthropicReply("done"));
    await expect(complete(BASE_REQ,"test",{before:async()=>"a",after:async()=>{throw new Error("accounting_unavailable");}})).rejects.toThrow("accounting_unavailable");
    expect(openaiCreate).not.toHaveBeenCalled();
  });
  test("captures refusal usage before returning",async()=>{
    anthropicCreate.mockResolvedValue(anthropicReply("", "refusal"));
    const after=vi.fn(async()=>{});
    await complete(BASE_REQ,"test",{before:async()=>"a",after});
    expect(after).toHaveBeenCalledWith("a",expect.objectContaining({refusal:true,usageKnown:true,usage:expect.objectContaining({input:10,output:5})}));
  });
  test("missing OpenAI usage remains distinguishable from a free call",async()=>{
    anthropicConfiguredMock.mockReturnValue(false);
    openaiCreate.mockResolvedValue({choices:[{message:{content:"done"}}]});
    const result=await complete(BASE_REQ,"test");
    expect(result.usageKnown).toBe(false);
  });
});

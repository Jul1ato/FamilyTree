import { describe, test, expect, vi, beforeEach } from "vitest";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";

// The fallback boundary: Anthropic first, OpenAI only on an AVAILABILITY
// failure, never on a refusal. Both provider clients are mocked so this
// runs with no API key and no network.

const { anthropicCreate, openaiCreate, openaiConfiguredMock } = vi.hoisted(() => ({
  anthropicCreate: vi.fn(),
  openaiCreate: vi.fn(),
  openaiConfiguredMock: vi.fn(() => true),
}));

vi.mock("../client", () => ({
  AI_MODEL: "test-model",
  AI_BETAS: ["test-beta"],
  getAnthropic: () => ({ beta: { messages: { create: anthropicCreate } } }),
}));

vi.mock("../openai", () => ({
  getOpenAI: () => ({ chat: { completions: { create: openaiCreate } } }),
  openaiConfigured: openaiConfiguredMock,
  openaiModel: () => "gpt-test",
}));

const { complete, isAvailabilityError } = await import("../complete");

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

describe("complete — Anthropic path", () => {
  test("returns the text and provider on success", async () => {
    anthropicCreate.mockResolvedValue(anthropicReply("hi there"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result).toEqual({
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

  test("a non-availability error propagates without touching OpenAI", async () => {
    anthropicCreate.mockRejectedValue(new APIError(401, {}, "bad key", new Headers()));
    await expect(complete(BASE_REQ, "test-site")).rejects.toThrow();
    expect(openaiCreate).not.toHaveBeenCalled();
  });
});

describe("complete — OpenAI fallback", () => {
  test("an availability failure retries once on OpenAI", async () => {
    anthropicCreate.mockRejectedValue(new APIConnectionError({ message: "down" }));
    openaiCreate.mockResolvedValue(openaiReply("from openai"));
    const result = await complete(BASE_REQ, "test-site");
    expect(result).toEqual({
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
    expect(result).toEqual({
      provider: "openai",
      refusal: true,
      text: "",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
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
});

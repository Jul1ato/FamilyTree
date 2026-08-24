import { describe, test, expect, vi, beforeEach } from "vitest";
import { APIConnectionError, APIError } from "@anthropic-ai/sdk";

// The tool-running counterpart to complete.test.ts: Anthropic's
// toolRunner passthrough, and — only on an availability failure — a
// hand-rolled OpenAI function-calling loop that dispatches the SAME
// tool objects chat-tools.ts builds.

const { toolRunner, openaiCreate, openaiConfiguredMock, anthropicConfiguredMock } =
  vi.hoisted(() => ({
    toolRunner: vi.fn(),
    openaiCreate: vi.fn(),
    openaiConfiguredMock: vi.fn(() => true),
    anthropicConfiguredMock: vi.fn(() => true),
  }));

vi.mock("../client", () => ({
  AI_MODEL: "test-model",
  AI_BETAS: ["test-beta"],
  anthropicConfigured: anthropicConfiguredMock,
  getAnthropic: () => ({ beta: { messages: { toolRunner } } }),
}));

vi.mock("../openai", () => ({
  getOpenAI: () => ({ chat: { completions: { create: openaiCreate } } }),
  openaiConfigured: openaiConfiguredMock,
  openaiModel: () => "gpt-test",
}));

const { completeWithTools } = await import("../tool-fallback");

function makeTool(name: string, run: (args: unknown) => Promise<string>) {
  return {
    name,
    description: `does ${name}`,
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run,
    parse: (v: unknown) => v,
  } as any;
}

const BASE_REQ = {
  system: "You are a test assistant.",
  messages: [{ role: "user" as const, content: "hello" }],
  maxTokens: 100,
  maxIterations: 4,
  tools: [makeTool("search", async () => "found nothing")],
};

beforeEach(() => {
  toolRunner.mockReset();
  openaiCreate.mockReset();
  openaiConfiguredMock.mockReset();
  openaiConfiguredMock.mockReturnValue(true);
  anthropicConfiguredMock.mockReset();
  anthropicConfiguredMock.mockReturnValue(true);
});

describe("completeWithTools — Anthropic path", () => {
  test("passes through the toolRunner result", async () => {
    toolRunner.mockResolvedValue({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "the answer" }],
      usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
    const result = await completeWithTools(BASE_REQ, "ai-chat");
    expect(result).toEqual({
      provider: "anthropic",
      refusal: false,
      text: "the answer",
      usage: { input: 5, output: 2, cacheRead: 0, cacheWrite: 0 },
    });
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  test("a refusal is returned as-is", async () => {
    toolRunner.mockResolvedValue({ stop_reason: "refusal", content: [], usage: {} });
    const result = await completeWithTools(BASE_REQ, "ai-chat");
    expect(result.refusal).toBe(true);
    expect(openaiCreate).not.toHaveBeenCalled();
  });
});

describe("completeWithTools — OpenAI fallback", () => {
  test("dispatches parallel tool calls and returns the final answer", async () => {
    toolRunner.mockRejectedValue(new APIConnectionError({ message: "down" }));

    const searchRun = vi.fn(async () => "search result");
    const lookupRun = vi.fn(async () => "lookup result");
    const req = {
      ...BASE_REQ,
      tools: [makeTool("search", searchRun), makeTool("lookup", lookupRun)],
    };

    openaiCreate
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              refusal: null,
              tool_calls: [
                { id: "call_1", type: "function", function: { name: "search", arguments: "{}" } },
                { id: "call_2", type: "function", function: { name: "lookup", arguments: "{}" } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: "final answer", refusal: null, tool_calls: [] } }],
        usage: { prompt_tokens: 20, completion_tokens: 8 },
      });

    const result = await completeWithTools(req, "ai-chat");

    expect(searchRun).toHaveBeenCalledTimes(1);
    expect(lookupRun).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      provider: "openai",
      refusal: false,
      text: "final answer",
      usage: { input: 20, output: 8, cacheRead: 0, cacheWrite: 0 },
    });

    // Both tool results were appended as role:"tool" messages keyed by
    // the call's own id, before the second round trip.
    const secondCallMessages = openaiCreate.mock.calls[1][0].messages;
    const toolMessages = secondCallMessages.filter((m: { role: string }) => m.role === "tool");
    expect(toolMessages).toEqual([
      { role: "tool", content: "search result", tool_call_id: "call_1" },
      { role: "tool", content: "lookup result", tool_call_id: "call_2" },
    ]);
  });

  test("a throwing tool run becomes an error string, and the loop continues", async () => {
    toolRunner.mockRejectedValue(new APIConnectionError({ message: "down" }));
    const failingRun = vi.fn(async () => {
      throw new Error("boom");
    });
    const req = { ...BASE_REQ, tools: [makeTool("search", failingRun)] };

    openaiCreate
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: null,
              refusal: null,
              tool_calls: [
                { id: "call_1", type: "function", function: { name: "search", arguments: "{}" } },
              ],
            },
          },
        ],
        usage: {},
      })
      .mockResolvedValueOnce({
        choices: [{ message: { content: "recovered", refusal: null, tool_calls: [] } }],
        usage: {},
      });

    const result = await completeWithTools(req, "ai-chat");
    expect(result.text).toBe("recovered");
    const toolMessage = openaiCreate.mock.calls[1][0].messages.find(
      (m: { role: string }) => m.role === "tool"
    );
    expect(toolMessage.content).toBe("Error: boom");
  });

  test("honors maxIterations and returns the last text without erroring", async () => {
    toolRunner.mockRejectedValue(new APIConnectionError({ message: "down" }));
    const req = { ...BASE_REQ, maxIterations: 2 };
    openaiCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: "still thinking",
            refusal: null,
            tool_calls: [
              { id: "call_x", type: "function", function: { name: "search", arguments: "{}" } },
            ],
          },
        },
      ],
      usage: {},
    });

    const result = await completeWithTools(req, "ai-chat");
    expect(openaiCreate).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      provider: "openai",
      refusal: false,
      text: "still thinking",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  });

  test("no OPENAI_API_KEY means no fallback", async () => {
    openaiConfiguredMock.mockReturnValue(false);
    const original = new APIConnectionError({ message: "down" });
    toolRunner.mockRejectedValue(original);
    await expect(completeWithTools(BASE_REQ, "ai-chat")).rejects.toBe(original);
    expect(openaiCreate).not.toHaveBeenCalled();
  });

  test("a disabled anthropic organization falls back rather than throwing", async () => {
    // Built with a realistic body — the SDK derives .message from it.
    toolRunner.mockRejectedValue(
      new APIError(
        400,
        {
          type: "error",
          error: {
            type: "invalid_request_error",
            message: "This organization has been disabled.",
          },
        },
        undefined,
        new Headers()
      )
    );
    openaiCreate.mockResolvedValue({
      choices: [{ message: { content: "answered anyway", refusal: null, tool_calls: [] } }],
      usage: {},
    });
    const result = await completeWithTools(BASE_REQ, "ai-chat");
    expect(result.provider).toBe("openai");
    expect(result.text).toBe("answered anyway");
  });

  test("with no anthropic key the tool loop runs on openai from the start", async () => {
    anthropicConfiguredMock.mockReturnValue(false);
    openaiCreate.mockResolvedValue({
      choices: [{ message: { content: "openai only", refusal: null, tool_calls: [] } }],
      usage: {},
    });
    const result = await completeWithTools(BASE_REQ, "ai-chat");
    expect(result.provider).toBe("openai");
    expect(toolRunner).not.toHaveBeenCalled();
  });
});

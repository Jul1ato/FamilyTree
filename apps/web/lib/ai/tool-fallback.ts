import "server-only";
import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import type OpenAI from "openai";
import { getAnthropic, anthropicConfigured, AI_MODEL, AI_BETAS } from "./client";
import { getOpenAI, openaiModel, openaiConfigured } from "./openai";
import { fallbackReason, logFallback, type CompleteResult } from "./complete";
import logger from "@/lib/logger";

// completeWithTools — the tool-running counterpart to complete(), for
// the one caller that needs it: the Ask-AI chat route. Same fallback
// contract (Anthropic first, OpenAI only on an availability failure,
// refusals never re-asked), but the OpenAI side has to run the tool
// loop itself rather than delegating to an SDK helper — chat.completions
// has no toolRunner.
//
// Chat's tools are plain betaTool()s: a JSON schema and a `run` function
// that closes over the request's own payload/proposals. Since `run`
// takes already-parsed input and doesn't touch anything provider-
// specific, the same tool objects work unmodified on both providers —
// nothing here re-implements what a tool does, only how its result gets
// back to the model.
//
// Deliberately NOT used by the enrich route: enrich optionally hands the
// model Anthropic's server-side `web_search_20260209` tool, which has no
// chat.completions equivalent. A fallback there would silently run a
// differently-capable research loop mid-request — worse than a clean
// 502 — so enrich stays on toolRunner only, with no OpenAI retry.

export interface ToolLoopRequest {
  /** Cached on the Anthropic path (chat always caches its system prompt) — no OpenAI equivalent, just sent as the system message there. */
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  maxIterations: number;
  tools: BetaRunnableTool[];
}

async function completeToolsAnthropic(req: ToolLoopRequest): Promise<CompleteResult> {
  const anthropic = getAnthropic();
  // Verbatim shape of the chat route's pre-existing toolRunner call —
  // this must not perturb the cached system block's cache_control
  // placement, or every turn pays full price for the prefix.
  const message = await anthropic.beta.messages.toolRunner({
    model: AI_MODEL,
    max_tokens: req.maxTokens,
    output_config: req.effort ? { effort: req.effort } : {},
    betas: [...AI_BETAS],
    fallbacks: "default",
    system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
    tools: req.tools,
    messages: req.messages,
    max_iterations: req.maxIterations,
  });

  if (message.stop_reason === "refusal") {
    return {
      provider: "anthropic",
      refusal: true,
      text: "",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
  }

  const text = message.content
    .filter((b): b is typeof b & { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return {
    provider: "anthropic",
    refusal: false,
    text,
    usage: {
      input: message.usage.input_tokens ?? 0,
      output: message.usage.output_tokens ?? 0,
      cacheRead: message.usage.cache_read_input_tokens ?? 0,
      cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
    },
  };
}

function toOpenAITools(tools: BetaRunnableTool[]): OpenAI.ChatCompletionTool[] {
  return tools.map((tool) => {
    const t = tool as unknown as { name: string; description: string; input_schema: unknown };
    return {
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema as Record<string, unknown>,
      },
    };
  });
}

function flattenToolOutput(output: string | Array<{ type: string; text?: string }>): string {
  if (typeof output === "string") return output;
  return output.map((block) => (typeof block.text === "string" ? block.text : JSON.stringify(block))).join("\n");
}

async function completeToolsOpenAI(req: ToolLoopRequest): Promise<CompleteResult> {
  const openai = getOpenAI();
  const toolsByName = new Map(
    req.tools.map((tool) => [(tool as unknown as { name: string }).name, tool])
  );
  const oaTools = toOpenAITools(req.tools);

  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: req.system },
    ...req.messages.map((m) => ({ role: m.role, content: m.content })),
  ] as OpenAI.ChatCompletionMessageParam[];

  let lastText = "";

  for (let iteration = 0; iteration < req.maxIterations; iteration++) {
    const completion = await openai.chat.completions.create({
      model: openaiModel(),
      max_completion_tokens: req.maxTokens,
      ...(req.effort ? { reasoning_effort: req.effort } : {}),
      tools: oaTools,
      messages,
    });

    const choice = completion.choices[0];
    if (!choice) break;

    if (choice.message.refusal) {
      return {
        provider: "openai",
        refusal: true,
        text: "",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
    }

    lastText = (choice.message.content ?? "").trim();
    type ToolCall = NonNullable<typeof choice.message.tool_calls>[number];
    const toolCalls = (choice.message.tool_calls ?? []).filter(
      (call): call is Extract<ToolCall, { type: "function" }> => call.type === "function"
    );

    if (toolCalls.length === 0) {
      return {
        provider: "openai",
        refusal: false,
        text: lastText,
        usage: {
          input: completion.usage?.prompt_tokens ?? 0,
          output: completion.usage?.completion_tokens ?? 0,
          cacheRead: 0,
          cacheWrite: 0,
        },
      };
    }

    messages.push({
      role: "assistant",
      content: choice.message.content ?? null,
      tool_calls: toolCalls,
    });

    const results = await Promise.all(
      toolCalls.map(async (call) => {
        const tool = toolsByName.get(call.function.name);
        if (!tool) {
          return { toolCallId: call.id, text: `Error: unknown tool ${call.function.name}` };
        }
        try {
          const args = JSON.parse(call.function.arguments || "{}");
          const output = await tool.run(args);
          return { toolCallId: call.id, text: flattenToolOutput(output) };
        } catch (err) {
          return {
            toolCallId: call.id,
            text: `Error: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      })
    );

    for (const r of results) {
      messages.push({ role: "tool", content: r.text, tool_call_id: r.toolCallId });
    }
  }

  // Iteration budget spent without a final answer — same posture as the
  // Anthropic path exhausting its own max_iterations: give back whatever
  // text the last turn produced rather than erroring.
  return {
    provider: "openai",
    refusal: false,
    text: lastText,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

export async function completeWithTools(
  req: ToolLoopRequest,
  site: string
): Promise<CompleteResult> {
  // See complete(): with no Anthropic key at all, OpenAI is the
  // provider rather than the fallback.
  if (!anthropicConfigured() && openaiConfigured()) {
    return completeToolsOpenAI(req);
  }

  try {
    return await completeToolsAnthropic(req);
  } catch (err) {
    const reason = fallbackReason(err);
    if (!reason) throw err;

    if (!openaiConfigured()) {
      logger.error(
        { err, site, reason },
        "ai: anthropic call failed and OPENAI_API_KEY is unset — no fallback available"
      );
      throw err;
    }

    logFallback(err, site, reason);
    return completeToolsOpenAI(req);
  }
}

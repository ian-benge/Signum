import { z } from "zod";
import { assertResearchRequest } from "./harness";
import { credentialFingerprint } from "./market-source";
import { massiveTechnicalProjection } from "./market-policy";
import { modelIds, type ModelProvider, type ModelRequest } from "./model";
import { ToolInput, toolDescriptions } from "./tools";
import { technicalDescriptions } from "./technical";

const descriptions = { ...toolDescriptions, ...technicalDescriptions };

// Both the token counter and generation must see the same instructions,
// strict response schema, user evidence and permitted function definitions.
function inputFor(request: ModelRequest) {
  return {
    model: modelIds.parse(request.model),
    instructions: request.systemPrompt,
    input: request.userPrompt,
    reasoning: { effort: "low" },
    parallel_tool_calls: false,
    tools: request.tools.map((name) => ({
      type: "function",
      name,
      description: descriptions[name],
      parameters: z.toJSONSchema(ToolInput),
      strict: true,
    })),
    text: {
      format: {
        type: "json_schema",
        name: request.task,
        strict: true,
        schema: z.toJSONSchema(request.schema),
      },
    },
  };
}

const count = z.object({ input_tokens: z.int().nonnegative() });
const envelope = z.object({
  status: z.string(),
  usage: count.extend({ output_tokens: z.int().nonnegative() }),
  output: z.array(
    z.object({
      type: z.string(),
      name: z.string().optional(),
      arguments: z.string().optional(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
    }),
  ),
});

function decode(response: z.infer<typeof envelope>): unknown {
  const items = response.output.filter((item) => item.type !== "reasoning");
  if (response.status !== "completed" || items.length !== 1) return null;
  const item = items[0];
  // Refusals, mixed answers, multiple calls and truncated JSON fail closed.
  // Retain the usage even when the payload is unusable.
  try {
    if (item.type === "function_call" && item.arguments) {
      return { call: { name: item.name, arguments: JSON.parse(item.arguments) } };
    }
    if (item.type === "message" && item.content?.length === 1) {
      const part = item.content[0];
      if (part.type === "output_text" && part.text) {
        const parsed: unknown = JSON.parse(part.text);
        return z.strictObject({ result: z.unknown() }).parse(parsed);
      }
    }
  } catch {
    return null;
  }
  return null;
}

// A transport name is not an identity. Only a frozen instance with these
// two guarded HTTP methods may receive a live research request.
const transports = new WeakSet<ModelProvider>();
export function isOpenAIProvider(provider: ModelProvider) {
  return transports.has(provider);
}

export function openAIProvider(
  key: string,
  onHttpError?: (error: { stage: "preflight" | "generation"; status: number }) => void,
): ModelProvider {
  if (!key.trim()) throw new Error("A dedicated research API key is required");
  const fingerprint = credentialFingerprint("openai", key);
  async function post(path: string, body: object, signal: AbortSignal): Promise<unknown> {
    const response = await fetch("https://api.openai.com/v1/responses" + path, {
      method: "POST",
      signal,
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      if (process.env.NODE_ENV === "development") {
        onHttpError?.({ stage: path ? "preflight" : "generation", status: response.status });
      }
      throw new Error("OpenAI request failed");
    }
    return response.json();
  }

  const provider: ModelProvider = {
    name: "openai",
    maySend(request) {
      try {
        assertResearchRequest(request, fingerprint);
        return true;
      } catch {
        return false;
      }
    },
    async countInput(request, signal) {
      assertResearchRequest(request, fingerprint);
      return count.parse(await post("/input_tokens", inputFor(request), signal)).input_tokens;
    },
    async generate(request, signal) {
      assertResearchRequest(request, fingerprint);
      const response = envelope.parse(
        await post(
          "",
          {
            ...inputFor(request),
            store: false,
            // No explicit breakpoints. Avoid cache writes for private EOD evidence.
            ...(request.context.technical?.source === massiveTechnicalProjection && {
              prompt_cache_options: { mode: "explicit" },
            }),
            service_tier: "default",
            max_output_tokens: request.maxTokens,
          },
          signal,
        ),
      );
      // Even a malformed upstream echo of the credential must stay out of
      // graph state, diagnostics, and subsequent prompts.
      const data = decode(response);
      return {
        data: JSON.stringify(data).includes(key) ? null : data,
        usage: {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
        },
      };
    },
  };
  transports.add(provider);
  return Object.freeze(provider);
}

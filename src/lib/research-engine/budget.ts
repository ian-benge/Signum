import { z } from "zod";
import type { Agent, ModelId, ModelProvider, ModelRequest, Usage } from "./model";

export const Limits = z.strictObject({
  maxModelCalls: z.int().min(0).max(6).default(4),
  maxRetries: z.int().min(0).max(2).default(1),
  maxIterations: z.int().min(0).max(3).default(3),
  maxToolCalls: z.int().min(0).max(1).default(1),
  maxTokens: z.int().min(0).max(50_000).default(12_000),
  maxOutputTokens: z.int().min(16).max(4_096).default(1_500),
  maxCostMicroUsd: z.int().min(0).max(150_000).default(150_000),
  timeoutMs: z.int().positive().max(90_000).default(20_000),
  runTimeoutMs: z.int().positive().max(180_000).default(65_000),
});
export type Limits = z.infer<typeof Limits>;

// The ordinary graph and --live smoke retain their $0.15 hard limit. The
// development comparison and one-call market CLI have a separate cap.
export const comparisonLimits = Limits.extend({
  maxCostMicroUsd: z.int().min(0).max(500_000).default(500_000),
  maxRetries: z.literal(0).default(0),
  maxModelCalls: z.int().min(0).max(3).default(3),
});

// Only used by the local, version-pinned historical CLI. At most four
// non-repeating reads, an assessment and synthesis. Never retry a verdict.
export const technicalLimits = comparisonLimits.extend({
  maxIterations: z.int().min(2).max(6).default(6),
  maxModelCalls: z.int().min(2).max(6).default(6),
  maxToolCalls: z.int().min(0).max(4).default(4),
  maxCostMicroUsd: z.int().min(0).max(1_000_000).default(1_000_000),
});

type Failure =
  | "model_limit"
  | "iteration_limit"
  | "token_limit"
  | "cost_limit"
  | "timeout"
  | "provider_error"
  | "permission_denied"
  | "usage_mismatch";
export type Attempt = {
  agent: Agent;
  model: ModelId;
  provider: ModelProvider["name"];
  promptVersion: string;
  iteration: number;
  attempt: number;
  latencyMs: number;
  status: Failure | "received";
  usage: Usage | null;
  reservedTokens: number;
  reservedNanoUsd: number;
};
export function initialBudget(limits: Limits) {
  return {
    deadline: Date.now() + limits.runTimeoutMs,
    iterations: 0,
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedNanoUsd: 0,
    reservedTokens: 0,
    reservedNanoUsd: 0,
    attempts: [] as Attempt[],
  };
}
export type Budget = ReturnType<typeof initialBudget>;

// Integer nanodollars per token. Standard short-context text rates as of
// 2026-12-18. Reserve higher rates for possible cache writes and regional
// premiums. No discount assumptions, hosted tools, priority or long contexts.
const rates = {
  "gpt-6-luna": { input: 100, output: 500, ceilingIn: 300, ceilingOut: 550 },
  "gpt-6.3-astra": { input: 8_000, output: 40_000, ceilingIn: 22_000, ceilingOut: 44_000 },
};

export class Deadline extends Error {}
// Abort fetch and also bound callers whose injected provider ignores AbortSignal.
export async function timed<T>(
  deadline: number,
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>,
) {
  const end = Math.min(deadline, Date.now() + timeoutMs);
  if (end <= Date.now()) throw new Deadline();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Deadline());
      controller.abort();
    }, end - Date.now());
  });
  try {
    const result = await Promise.race([work(controller.signal), timeout]);
    if (Date.now() >= end) throw new Deadline();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

const tokenCount = z.int().nonnegative().max(2_000_000);
const usage = z.object({ inputTokens: tokenCount, outputTokens: tokenCount });

// The caller passes a private copy of this invocation's ledger. A failed
// generation may still be billed, so its full reservation survives a retry.
export async function ask(
  provider: ModelProvider,
  request: ModelRequest,
  budget: Budget,
  limits: Limits,
): Promise<{ data: unknown } | { failure: Failure }> {
  if (budget.iterations >= limits.maxIterations) return { failure: "iteration_limit" };
  budget.iterations++;
  const { task: agent, model, promptVersion, maxTokens } = request;
  const rate = rates[model];
  const priced = provider.name === "openai";
  const ceiling = (input: number, output: number) =>
    priced ? input * rate.ceilingIn + output * rate.ceilingOut : 0;
  for (let attempt = 1; ; attempt++) {
    if (Date.now() >= budget.deadline) return { failure: "timeout" };
    if (budget.modelCalls >= limits.maxModelCalls) return { failure: "model_limit" };
    if (budget.reservedTokens + maxTokens > limits.maxTokens) return { failure: "token_limit" };
    if (budget.reservedNanoUsd + ceiling(0, maxTokens) > limits.maxCostMicroUsd * 1000)
      return { failure: "cost_limit" };

    if ((priced && !provider.maySend) || (provider.maySend && !provider.maySend(request)))
      return { failure: "permission_denied" };
    // One attempt includes at most one preflight and one generation.
    budget.modelCalls++;
    const event: Attempt = {
      agent,
      model,
      promptVersion,
      iteration: budget.iterations,
      provider: provider.name,
      attempt,
      latencyMs: 0,
      status: "provider_error",
      usage: null,
      reservedTokens: 0,
      reservedNanoUsd: 0,
    };
    budget.attempts.push(event);
    const started = performance.now();
    const deadline = Math.min(budget.deadline, Date.now() + limits.timeoutMs);
    function reserve(input: number, output: number) {
      budget.reservedTokens += input + output - event.reservedTokens;
      budget.reservedNanoUsd += ceiling(input, output) - event.reservedNanoUsd;
      event.reservedTokens = input + output;
      event.reservedNanoUsd = ceiling(input, output);
    }
    try {
      const input = tokenCount.parse(
        await timed(deadline, limits.timeoutMs, (signal) => provider.countInput(request, signal)),
      );
      if (budget.reservedTokens + input + maxTokens > limits.maxTokens) {
        event.status = "token_limit";
        return { failure: event.status };
      }
      if (budget.reservedNanoUsd + ceiling(input, maxTokens) > limits.maxCostMicroUsd * 1000) {
        event.status = "cost_limit";
        return { failure: event.status };
      }
      if ((priced && !provider.maySend) || (provider.maySend && !provider.maySend(request))) {
        event.status = "permission_denied";
        return { failure: event.status };
      }
      reserve(input, maxTokens);
      const result = await timed(deadline, limits.timeoutMs, (signal) =>
        provider.generate(request, signal),
      );
      event.usage = usage.parse(result.usage);
      const { inputTokens, outputTokens } = event.usage;
      budget.inputTokens += inputTokens;
      budget.outputTokens += outputTokens;
      if (priced) budget.estimatedNanoUsd += inputTokens * rate.input + outputTokens * rate.output;
      reserve(inputTokens, outputTokens);
      if (inputTokens > input || outputTokens > maxTokens) {
        event.status = "usage_mismatch";
        return { failure: event.status };
      }
      event.status = "received";
      return { data: result.data };
    } catch (error) {
      event.status = error instanceof Deadline ? "timeout" : "provider_error";
      if (attempt > limits.maxRetries) return { failure: event.status };
    } finally {
      // Covers the complete attempt, including token counting and any failed I/O.
      event.latencyMs = Math.round(performance.now() - started);
    }
  }
}

import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";

export function assertLocalExecution(paid: boolean, market = true) {
  if (paid && process.env.SIGNUM_RESEARCH_LIVE !== "1")
    throw new Error("Paid market research requires explicit shell opt-in");
  if (market && (process.env.NODE_ENV === "production" || process.env.VERCEL))
    throw new Error("Research requires local development");
  if (
    LangChainTracer.getTraceableRunTree()?.tracingEnabled ||
    [
      "LANGCHAIN_TRACING",
      "LANGCHAIN_TRACING_V2",
      "LANGSMITH_TRACING",
      "LANGSMITH_TRACING_V2",
      "LANGCHAIN_VERBOSE",
    ].some((name) => {
      const value = process.env[name]?.trim().toLowerCase();
      return value && value !== "false" && value !== "0";
    })
  )
    throw new Error("Disable hosted tracing and verbose logging for market research");
}

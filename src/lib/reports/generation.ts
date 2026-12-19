export const editorialTasks = [
  "causal_synthesis",
  "section_drafting",
  "editorial_pass",
] as const;
export type EditorialTask = (typeof editorialTasks)[number];

export type ReportGeneration = {
  method: "deterministic" | "mock" | "ai_assisted";
  // A response may be received but withheld by the editorial review.
  completed: EditorialTask[];
  reason?:
    | "processing_restriction"
    | "provider_failure"
    | "model_failure"
    | "insufficient_evidence"
    | "editor_rejected";
};

export function reportGenerationLabel(generation?: ReportGeneration) {
  if (!generation) return "Generation method not recorded";
  if (generation.method === "ai_assisted")
    return "AI-assisted editing · figures and sources added locally";
  if (generation.method === "mock")
    return "Deterministic analysis · simulated editorial review";
  const reasons = {
    processing_restriction: "external processing restricted",
    provider_failure: "AI provider unavailable",
    model_failure: "invalid model response",
    insufficient_evidence: "insufficient evidence for editing",
    editor_rejected: "AI draft withheld after review",
  };
  return generation.reason
    ? "Deterministic analysis · " + reasons[generation.reason]
    : "Deterministic analysis";
}

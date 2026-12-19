import { snapshotIds, type Research } from "./state";

// Project LangGraph's updates onto a small allowlist. Never log the whole update.
export function traceEvent(node: string, update: Partial<Research>) {
  const { snapshot, quant, catalyst, followUpFindings, hypothesis, verdict } = update;
  const evidenceIds = snapshot ? snapshotIds(snapshot) : [...(verdict?.checkedIds ?? [])];
  if (followUpFindings) evidenceIds.push(...followUpFindings.map((article) => article.id));
  const observation = quant?.observation ?? hypothesis?.observation;
  const candidate = catalyst?.candidate ?? hypothesis?.candidate;
  if (quant?.measurements) evidenceIds.push(...quant.measurements.map((item) => item.id));
  else if (observation) evidenceIds.push(...observation.evidenceIds);
  if (candidate) evidenceIds.push(candidate.evidenceId);
  const status =
    verdict?.status ?? update.terminationReason ?? update.researchDecision ?? "completed";
  if (update.modelReview) {
    return {
      node,
      evidenceIds: update.modelReview.checkedIds,
      status: update.modelReview.status,
      reason: update.modelReview.reason,
      baseline: verdict?.status,
    };
  }
  const agent = update.agent;
  if (agent && node === "FollowUp") {
    return {
      node,
      evidenceIds: [...evidenceIds, ...agent.supplements.map((item) => item.id)],
      status: agent.failure ?? status,
      tool: agent.technical?.reads.at(-1) ?? agent.lookup,
      attempts: update.researchAttempts,
    };
  }
  if (
    agent &&
    (node === "CatalystModel" || node === "TechnicalModel" || node === "SynthesisModel")
  ) {
    const { attempts, modelCalls, inputTokens, outputTokens, estimatedNanoUsd, reservedNanoUsd } =
      agent.budget;
    return {
      node,
      evidenceIds,
      status:
        agent.failure ??
        (agent.rejected
          ? "rejected"
          : agent.pending || agent.technical?.pending
            ? "requested"
            : (agent.result?.kind ?? "assessment")),
      tool: agent.technical?.pending ?? agent.pending,
      modelCalls,
      inputTokens,
      outputTokens,
      estimatedNanoUsd,
      reservedNanoUsd,
      attempts:
        agent.failure === "iteration_limit"
          ? []
          : attempts.filter((entry) => entry.iteration === agent.budget.iterations),
    };
  }
  return { node, evidenceIds, status };
}

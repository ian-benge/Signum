import { snapshotIds, type Research } from "./state";

// Project LangGraph's updates onto a small allowlist. Never log the whole update.
export function traceEvent(node: string, update: Partial<Research>) {
  const { snapshot, quant, catalyst, followUpFindings, hypothesis, verdict } = update;
  const evidenceIds = snapshot ? snapshotIds(snapshot) : [...(verdict?.checkedIds ?? [])];
  if (followUpFindings) evidenceIds.push(...followUpFindings.map((article) => article.id));
  const observation = quant?.observation ?? hypothesis?.observation;
  const candidate = catalyst?.candidate ?? hypothesis?.candidate;
  if (observation) evidenceIds.push(...observation.evidenceIds);
  if (candidate) evidenceIds.push(candidate.evidenceId);
  const status =
    verdict?.status ?? update.terminationReason ?? update.researchDecision ?? "completed";
  return { node, evidenceIds, status };
}

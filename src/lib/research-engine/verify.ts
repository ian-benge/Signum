import { snapshotIds, type Research } from "./state";

// Verify trusts only the eligible snapshot. Neither branch's summary is an input.
export function verify({
  snapshot,
  hypothesis,
}: Pick<Research, "snapshot" | "hypothesis">): Pick<Research, "verdict"> {
  const { previousClose, latest, article } = snapshot;
  const { observation, candidate, inference } = hypothesis;
  const checkedIds = snapshotIds(snapshot);
  const rejected = {
    verdict: { checkedIds, status: "rejected", reason: "unsupported_claim" },
  } as const;

  if (!previousClose || !latest || latest.observedAt <= previousClose.observedAt) {
    if (observation || candidate || inference) return rejected;
    return { verdict: { checkedIds, status: "unresolved", reason: "missing_prices" } };
  }

  // Check both the source roles and the number. A real ID alone proves very little.
  const returnPct = ((latest.price - previousClose.price) / previousClose.price) * 100;
  if (
    !observation ||
    observation.evidenceIds[0] !== previousClose.id ||
    observation.evidenceIds[1] !== latest.id ||
    observation.returnPct !== returnPct
  ) {
    return rejected;
  }
  if (
    candidate &&
    (!article ||
      candidate.evidenceId !== article.id ||
      candidate.event !== article.event ||
      article.publishedAt <= previousClose.observedAt ||
      article.publishedAt > latest.observedAt)
  ) {
    return rejected;
  }
  if (!inference)
    return { verdict: { checkedIds, status: "unresolved", reason: "no_supported_reaction" } };
  if (!candidate || returnPct <= 0) return rejected;

  // "Supported" applies only to the plausibility of a reaction. Causality stays unknown.
  return { verdict: { checkedIds, status: "supported", reason: "plausible_reaction" } };
}

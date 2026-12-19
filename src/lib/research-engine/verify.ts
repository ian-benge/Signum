import { inPriceWindow, isEligible } from "./evidence";
import type { Research } from "./state";
import { reviewModel } from "./claims";
import { verifyMarketQuant } from "./market-verification";

// "Supported" below concerns the deterministic possible reaction only.
// Even completely grounded observations cannot verify a forward prediction.
export function verifyResearch(state: Research) {
  const { verdict } = verify(state);
  return { verdict, ...(state.agent && { modelReview: reviewModel(state, verdict) }) };
}

// Recheck both sources without trusting the specialists or the Supervisor's decision.
export function verify({
  symbol,
  cutoff,
  snapshot,
  followUpFindings,
  hypothesis,
  quant,
}: Pick<Research, "symbol" | "cutoff" | "snapshot" | "followUpFindings" | "hypothesis"> &
  Partial<Pick<Research, "quant">>): Pick<Research, "verdict"> {
  const { previousClose, latest, article } = snapshot;
  const { observation, candidate, inference } = hypothesis;
  const checkedIds: string[] = [];
  const rejected = {
    verdict: { checkedIds, status: "rejected", reason: "unsupported_claim" },
  } as const;

  const run = { symbol, cutoff };
  if (snapshot.market) {
    const ids = quant && verifyMarketQuant({ symbol, cutoff, snapshot, quant, followUpFindings });
    if (!ids || candidate || inference || hypothesis.cause !== "unknown") return rejected;
    checkedIds.push(...ids);
  }
  const seen = new Set<string>();
  for (const item of [previousClose, latest, article, ...followUpFindings]) {
    if (!item) continue;
    if (!isEligible(run, item) || seen.has(item.id)) return rejected;
    seen.add(item.id);
    if (!snapshot.market) checkedIds.push(item.id);
  }
  // Validate even uncited findings. Synthesis may select just one of several matches.
  if (
    followUpFindings.some(
      (item) => item.event !== "contract_award" || !inPriceWindow(snapshot, item),
    )
  ) {
    return rejected;
  }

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
  if (candidate) {
    const cited = [article, ...followUpFindings].find((item) => item?.id === candidate.evidenceId);
    if (!cited || candidate.event !== cited.event || !inPriceWindow(snapshot, cited))
      return rejected;
  }
  if (!inference)
    return {
      verdict: {
        checkedIds,
        status: "unresolved",
        reason: snapshot.market ? "verified_market_observations" : "no_supported_reaction",
      },
    };
  if (!candidate || returnPct <= 0) return rejected;

  // "Supported" applies only to the plausibility of a reaction. Causality stays unknown.
  return { verdict: { checkedIds, status: "supported", reason: "plausible_reaction" } };
}

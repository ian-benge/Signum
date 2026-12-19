import type { MarketBar } from "./market";
import type { MarketMeasurement } from "./market-quant";

// This is a data-minimization boundary, not a claim that ratios are unlicensed.
// Exact share volume is a source field. Dollar change + return can reveal prices.
// New Quant measurements stay local unless reviewed for the entire combination.
export const marketModelKinds = [
  "return_pct",
  "intraday_return_pct",
  "return_5_session_pct",
  "return_21_session_pct",
  "spy_return_pct",
  "relative_to_spy_pp",
  "relative_volume_20_session",
  "realized_volatility_21_session_pct",
] as const satisfies readonly MarketMeasurement["kind"][];

const candidates = new Set<string>(marketModelKinds);
export type ModelMeasurement = MarketMeasurement & { kind: (typeof marketModelKinds)[number] };
export function modelMeasurements(measurements: readonly MarketMeasurement[]) {
  return measurements.filter(
    (item): item is ModelMeasurement =>
      candidates.has(item.kind) && ["percent", "percentage_points", "multiple"].includes(item.unit),
  );
}

type Source = Pick<MarketBar, "provider" | "feed" | "licenseScopeId" | "interval" | "latency">;

// No provider has been confirmed for this exact use. Only add a reviewed grant
// covering this account, this entire projection, both OpenAI endpoints and
// private developer output. Narrow the policy first for any partial grant.
// A local product scope or runtime flag cannot create this permission.
const reviewedOpenAIGrants: readonly (Source & { approvalReference: string })[] = [];

export function hasReviewedOpenAIGrant(source: Source): boolean {
  return reviewedOpenAIGrants.some(
    (grant) =>
      grant.approvalReference.trim() !== "" &&
      grant.provider === source.provider &&
      grant.feed === source.feed &&
      grant.licenseScopeId === source.licenseScopeId &&
      grant.interval === source.interval &&
      grant.latency === source.latency,
  );
}

import { permitsProcessing } from "../ai/evidence-policy";
import { massiveTechnicalProjection } from "../ai/reviewed-grants";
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

export const technicalKinds = [
  ...marketModelKinds,
  "close_vs_sma_20_session_pct",
  "drawdown_20_session_pct",
  "up_sessions_10_pct",
  "rsi_14",
  "realized_volatility_5_session_pct",
  "relative_volume_5_vs_20_session",
  "relative_to_spy_5_session_pp",
  "relative_to_spy_21_session_pp",
  "spy_correlation_21_session",
  "spy_beta_21_session",
] as const satisfies readonly MarketMeasurement["kind"][];
const legacy = new Set<string>(marketModelKinds);
const technical = new Set<string>(technicalKinds);
export type ModelMeasurement = MarketMeasurement & { kind: (typeof technicalKinds)[number] };
export function modelMeasurements(measurements: readonly MarketMeasurement[], expanded = false) {
  const candidates = expanded ? technical : legacy;
  return measurements.filter(
    (item): item is ModelMeasurement =>
      candidates.has(item.kind) &&
      (["percent", "percentage_points", "multiple"].includes(item.unit) ||
        (expanded && ["coefficient", "index_points"].includes(item.unit))),
  );
}

export const marketProjection = "research-market-synthesis@v3";
export { massiveTechnicalProjection };

export function hasReviewedOpenAIGrant(
  source: MarketBar,
  account?: string,
  processorFingerprint?: string,
  projection: typeof marketProjection | typeof massiveTechnicalProjection = marketProjection,
): boolean {
  const target = {
    application: "research_cli",
    use: "personal_inference",
    projection: source.provider === "kaggle" ? "research-historical-technical@v1" : projection,
    retention: "store_false_default_monitoring_private_output",
    processorFingerprint,
  } as const;
  return (["openai_count", "openai"] as const).every((destination) =>
    permitsProcessing(source, account, { ...target, destination }),
  );
}

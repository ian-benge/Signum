import { z } from "zod";
import type { ModelMeasurement } from "./market-policy";

// These tools only inspect a single already captured and verified Quant result.
// No model-specified dates, URLs, queries, code, credentials or provider reads.
export const technicalTools = z.enum([
  "inspectTrendStructure",
  "analyzeVolumeBehavior",
  "analyzeVolatilityRegime",
  "compareBenchmarkPerformance",
]);
export type TechnicalTool = z.infer<typeof technicalTools>;
export const technicalDescriptions: Record<TechnicalTool, string> = {
  inspectTrendStructure:
    "Inspect momentum, persistence, distance from the moving average and drawdown.",
  analyzeVolumeBehavior:
    "Check recent sustained participation versus the prior daily volume baseline.",
  analyzeVolatilityRegime:
    "Contrast short and longer realized volatility with open-to-close behavior.",
  compareBenchmarkPerformance:
    "Test relative momentum, correlation and beta versus SPY on matched windows.",
};
const groups: Record<TechnicalTool, readonly ModelMeasurement["kind"][]> = {
  inspectTrendStructure: [
    "close_vs_sma_20_session_pct",
    "drawdown_20_session_pct",
    "up_sessions_10_pct",
    "rsi_14",
    "return_21_session_pct",
  ],
  analyzeVolumeBehavior: ["relative_volume_5_vs_20_session", "relative_volume_20_session"],
  analyzeVolatilityRegime: [
    "intraday_return_pct",
    "realized_volatility_5_session_pct",
    "realized_volatility_21_session_pct",
  ],
  compareBenchmarkPerformance: [
    "spy_return_pct",
    "relative_to_spy_5_session_pp",
    "relative_to_spy_21_session_pp",
    "spy_correlation_21_session",
    "spy_beta_21_session",
  ],
};
export type TechnicalRun = {
  context: "light" | "rich";
  reads: TechnicalTool[];
  pending?: TechnicalTool;
};
export function technicalView(allowed: readonly ModelMeasurement[], run: TechnicalRun) {
  const kinds = new Set<ModelMeasurement["kind"]>([
    "return_pct",
    "return_5_session_pct",
    "relative_to_spy_pp",
    "relative_volume_20_session",
  ]);
  if (run.context === "rich") {
    kinds.add("return_21_session_pct");
    kinds.add("close_vs_sma_20_session_pct");
    kinds.add("realized_volatility_21_session_pct");
    kinds.add("relative_to_spy_5_session_pp");
  }
  for (const name of run.reads) for (const kind of groups[name]) kinds.add(kind);
  return allowed.filter((row) => kinds.has(row.kind));
}
export function remainingTools(allowed: readonly ModelMeasurement[], run: TechnicalRun) {
  const seen = new Set(technicalView(allowed, run).map((row) => row.kind));
  return technicalTools.options.filter(
    (name) =>
      !run.reads.includes(name) &&
      allowed.some((row) => !seen.has(row.kind) && groups[name].includes(row.kind)),
  );
}
// Reconstruct the exact delta for a local trace. The tool itself never
// supplies new values or additional rights.
export function latestTechnicalFindings(allowed: readonly ModelMeasurement[], run: TechnicalRun) {
  if (!run.reads.length) return [];
  const previous = technicalView(allowed, { ...run, reads: run.reads.slice(0, -1) });
  return technicalView(allowed, run).filter((row) => !previous.includes(row));
}
export function validReads(allowed: readonly ModelMeasurement[], run: TechnicalRun) {
  return (
    ["light", "rich"].includes(run.context) &&
    run.reads.length <= technicalTools.options.length &&
    run.reads.every((name, i) =>
      remainingTools(allowed, { ...run, reads: run.reads.slice(0, i) }).includes(name),
    )
  );
}

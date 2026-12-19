import { nyWallClock, scannerSessionBounds } from "../scanner/session";

// A forecast starts at the evidence close. A hypothetical execution must wait
// for an eligible open after the completed and verified response. No fills here.
export function forecastTiming(
  referenceCloseAt: string,
  evidenceAvailableAt: string,
  evidenceCutoffAt: string,
  hypothesisGeneratedAt: string,
  verifiedAt: string,
  sessions: number,
) {
  const times = [
    referenceCloseAt,
    evidenceAvailableAt,
    evidenceCutoffAt,
    hypothesisGeneratedAt,
    verifiedAt,
  ].map(Date.parse);
  if (
    times.some((t, i) => !Number.isFinite(t) || (i > 0 && t < times[i - 1])) ||
    !Number.isInteger(sessions) ||
    sessions < 1 ||
    sessions > 365
  )
    throw new Error("Invalid forecast clock");
  let earliestEligibleExecutionAt: string | null = null;
  let evaluationEndpoint: string | null = null;
  const day = Date.parse(referenceCloseAt.slice(0, 10) + "T17:00:00Z");
  let remaining = sessions;
  // The repository calendar ends in 2027. Never infer later holidays.
  for (let i = 1; i <= 550; i++) {
    const date = new Date(day + i * 86_400_000);
    if (date.getUTCFullYear() > 2027 || date.getUTCFullYear() < 2024) break;
    const bounds = scannerSessionBounds(date);
    if (!bounds.isTradingDay) continue;
    const open = nyWallClock(date, bounds.regularOpenHm);
    if (!earliestEligibleExecutionAt && open.getTime() > times[4])
      earliestEligibleExecutionAt = open.toISOString();
    if (--remaining === 0) {
      evaluationEndpoint = nyWallClock(date, bounds.regularCloseHm).toISOString();
      break;
    }
  }
  return {
    referenceCloseAt,
    evidenceAvailableAt,
    evidenceCutoffAt,
    hypothesisGeneratedAt,
    verifiedAt,
    sessions,
    evaluationEndpoint,
    earliestEligibleExecutionAt,
    referencePriceBasis: "split_adjusted_regular_close",
    executionConvention: "first_regular_open_after_verification_within_horizon",
    simulatedExecutionPrice: null,
    evaluation: "close_to_close_forecast_only",
    executablePerformance: false,
  } as const;
}

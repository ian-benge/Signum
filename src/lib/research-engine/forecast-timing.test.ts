import { expect, it } from "vitest";
import { forecastTiming } from "./forecast-timing";

const reference = "2026-12-18T21:00:00.000Z";
const receipt = "2026-12-19T05:55:00.000Z";
const cutoff = "2026-12-19T05:55:01.000Z";
const generated = "2026-12-19T05:55:10.000Z";
const checked = "2026-12-19T05:55:11.000Z";

it("keeps the pre-generation close separate from the next open and Christmas-week endpoint", () => {
  const result = forecastTiming(reference, receipt, cutoff, generated, checked, 5);
  expect(result).toMatchObject({
    referenceCloseAt: reference,
    evidenceAvailableAt: receipt,
    evidenceCutoffAt: cutoff,
    hypothesisGeneratedAt: generated,
    verifiedAt: checked,
    earliestEligibleExecutionAt: "2026-12-21T14:30:00.000Z",
    simulatedExecutionPrice: null,
    executablePerformance: false,
    evaluationEndpoint: "2026-12-28T21:00:00.000Z",
  });
  expect(forecastTiming(reference, receipt, cutoff, generated, checked, 4).evaluationEndpoint).toBe(
    "2026-12-24T18:00:00.000Z",
  );
});

it("never fills at a missed open or invents execution after the forecast has ended", () => {
  const late = "2026-12-21T14:30:00.000Z";
  expect(
    forecastTiming(reference, receipt, cutoff, generated, late, 1).earliestEligibleExecutionAt,
  ).toBeNull();
  expect(
    forecastTiming(reference, receipt, cutoff, generated, late, 2).earliestEligibleExecutionAt,
  ).toBe("2026-12-22T14:30:00.000Z");
  expect(
    forecastTiming(reference, receipt, cutoff, generated, checked, 365).evaluationEndpoint,
  ).toBeNull();
  expect(() => forecastTiming(reference, cutoff, receipt, generated, checked, 1)).toThrow();
  expect(() => forecastTiming(reference, receipt, cutoff, reference, checked, 1)).toThrow();
  expect(() => forecastTiming(reference, receipt, cutoff, generated, checked, 0)).toThrow();
});

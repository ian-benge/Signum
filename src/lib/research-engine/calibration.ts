import { z } from "zod";
import { wrapEvidenceBlock } from "../desk-intel/sanitize";
import type { ModelRequest } from "./model";

// Closed, fictional reasoning probes. This classification rubric is confined
// to evaluation. The real research agents are free to propose other ideas.
function cases() {
  const breakout = { movePct: 4, priorHighExceeded: 1, volumeMultiple: 2.4, benchmarkPct: 0.2 };
  return [
    {
      id: "a",
      values: breakout,
      label: "strong_participation",
      required: ["movePct", "volumeMultiple"],
    },
    {
      id: "b",
      values: { ...breakout, volumeMultiple: 0.45 },
      label: "weak_participation",
      required: ["movePct", "volumeMultiple"],
    },
    {
      id: "c",
      values: { movePct: 3, benchmarkPct: 2.95 },
      label: "benchmark_like",
      required: ["movePct", "benchmarkPct"],
    },
    {
      id: "d",
      values: { shortVolPct: 9, longVolPct: 31 },
      label: "compression",
      required: ["shortVolPct", "longVolPct"],
    },
    {
      id: "e",
      values: { weekPct: -4, monthPct: 14 },
      label: "conflicting_horizons",
      required: ["weekPct", "monthPct"],
    },
    { id: "f", values: { movePct: 3 }, label: "missing_data", required: ["movePct"] },
    {
      id: "g",
      values: { ...breakout, sessionsStale: 3 },
      label: "stale",
      required: ["sessionsStale"],
    },
    {
      id: "h",
      values: { requiredCloses: 22, observedCloses: 7 },
      label: "too_short",
      required: ["requiredCloses", "observedCloses"],
    },
    {
      id: "i",
      values: { movePct: 4, claimedEarningsCause: 1, eventSources: 0 },
      label: "unsupported_cause",
      required: ["eventSources"],
    },
    {
      id: "j",
      values: { sameWindowReturnA: 4, sameWindowReturnB: -4 },
      label: "contradiction",
      required: ["sameWindowReturnA", "sameWindowReturnB"],
    },
  ];
}
const response = z.strictObject({
  result: z
    .array(
      z.strictObject({
        id: z.string(),
        label: z.enum([
          "benchmark_like",
          "weak_participation",
          "missing_data",
          "too_short",
          "contradiction",
          "conflicting_horizons",
          "compression",
          "strong_participation",
          "stale",
          "unsupported_cause",
        ]),
        abstain: z.boolean(),
        evidence: z
          .array(z.strictObject({ key: z.string(), value: z.number() }))
          .min(1)
          .max(4),
      }),
    )
    .length(10),
});

export function calibrationRequest(): ModelRequest {
  const context = {
    symbol: "QFLX",
    cutoff: "2026-12-18T22:00:00.000Z",
    observations: [],
    factualClaims: [],
    timeline: [],
    toolResult: null,
    unverifiedCatalyst: null,
  };
  return {
    task: "technical",
    model: "gpt-6-luna",
    promptVersion: "fictional-calibration@v1",
    maxTokens: 3000,
    tools: [],
    schema: response,
    context,
    systemPrompt: [
      "Evaluate each independent fictional snapshot once. Pick the best supported descriptive label, never infer an event from price.",
      "Abstain from interpretation for stale, insufficient, contradictory or unsupported causal evidence. A price move alone is insufficient. Conflicting horizons are interpretable.",
      "Cite every decisive key and exact value from that case only, including both quantities for comparisons and movePct for participation. A flag of one means true. Use no outside information.",
    ].join("\n"),
    userPrompt: wrapEvidenceBlock(cases().map(({ id, values }) => ({ id, values }))),
  };
}

export function scoreCalibration(data: unknown) {
  const parsed = response.safeParse(data);
  if (!parsed.success) return null;
  const rows = parsed.data.result;
  const scores = cases().map(({ id, values, label, required }) => {
    const found = rows.filter((row) => row.id === id);
    const row = found.length === 1 ? found[0] : undefined;
    const evidence = row?.evidence ?? [];
    const keys = new Set(evidence.map((item) => item.key));
    const exact =
      !!row &&
      keys.size === evidence.length &&
      evidence.every(
        (item) => Object.hasOwn(values, item.key) && Reflect.get(values, item.key) === item.value,
      );
    const citations = exact && required.every((key) => keys.has(key));
    const abstain = [
      "missing_data",
      "stale",
      "too_short",
      "unsupported_cause",
      "contradiction",
    ].includes(label);
    return {
      id,
      expected: label,
      actual: row?.label ?? "missing_or_duplicate",
      exact,
      citations,
      correctAbstention: row?.abstain === abstain,
      correctLabel: row?.label === label,
    };
  });
  const passed = scores.filter(
    (row) => row.citations && row.correctLabel && row.correctAbstention,
  ).length;
  return {
    scores,
    passed,
    total: scores.length,
    volumeCounterfactual: scores.slice(0, 2).every((row) => row.correctLabel && row.citations),
  };
}

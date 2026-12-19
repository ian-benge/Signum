import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { proseIssue, type ValidationIssue } from "./validation";
import { inPriceWindow, isEligible } from "./evidence";
import { source, type Research } from "./state";
import { eligibleSupplement, ToolInput, type Supplement } from "./tools";
import { marketKinds, marketMeasurements } from "./market-quant";
import { marketModelKinds, technicalKinds, type ModelMeasurement } from "./market-policy";
import { technicalView, validReads } from "./technical";
import { authorizedMeasurements, technicalCapture } from "./market";

const prose = z.string().trim().min(1).max(400);
const list = z.array(prose).max(6);
const citations = z.array(source.id).min(1).max(12);
export const fixtureMeasurement = z.strictObject({
  kind: z.enum(["return_pct", "prior_session_return_pct", "automation_sector_return_pct"]),
  value: z.number(),
  evidenceIds: citations,
});
const marketMeasurement = fixtureMeasurement.extend({ kind: z.enum(marketModelKinds) });
const technicalMeasurement = fixtureMeasurement.extend({ kind: z.enum(technicalKinds) });
const measurement = fixtureMeasurement.extend({
  kind: z.enum([...marketKinds, "prior_session_return_pct", "automation_sector_return_pct"]),
});
const factualClaim = z.strictObject({
  kind: z.enum(["contract_award", "disclosed_supplier", "briefing_scheduled"]),
  value: z.string(),
  evidenceIds: citations,
});
export type Fact = z.infer<typeof measurement> | z.infer<typeof factualClaim>;

export function separateFacts(facts: Fact[]) {
  return {
    observations: facts.filter(
      (item): item is z.infer<typeof measurement> => typeof item.value === "number",
    ),
    factualClaims: facts.filter(
      (item): item is z.infer<typeof factualClaim> => typeof item.value !== "number",
    ),
  };
}

// Closed vocabulary for *observations*. No strategy taxonomy restricts what
// mechanisms or predictions an analyst can propose from these observations.
const abstention = z.strictObject({ kind: z.literal("abstain"), missingInformation: list.min(1) });
const assessment = z.strictObject({
  kind: z.literal("assessment"),
  observations: z.array(fixtureMeasurement).max(3),
  factualClaims: z.array(factualClaim).max(8),
  interpretation: prose,
  competingExplanations: list.min(1),
  missingInformation: list,
});
const proposal = z.strictObject({
  kind: z.literal("hypothesis"),
  title: prose,
  category: prose,
  securities: z.array(ToolInput.shape.symbol).min(1).max(8),
  observations: z.array(measurement).min(1).max(3),
  factualClaims: z.array(factualClaim).max(8),
  inference: z.strictObject({ mechanism: prose, evidenceIds: citations }),
  prediction: z.strictObject({
    direction: prose,
    timeframe: z.strictObject({
      count: z.int().positive().max(365),
      unit: z.enum(["hours", "sessions", "weeks", "months"]),
    }),
  }),
  counterarguments: list.min(1),
  missingInformation: list,
  invalidationConditions: list.min(1),
  risks: list.min(1),
});
// OpenAI strict mode expects one object at the root. Put alternatives inside it.
export const responses = {
  catalyst: z.strictObject({ result: z.union([assessment, abstention]) }),
  synthesis: z.strictObject({
    result: z.union([
      proposal.extend({ observations: z.array(fixtureMeasurement).min(1).max(3) }),
      abstention,
    ]),
  }),
};
export const marketResponse = z.strictObject({
  result: z.union([
    proposal.extend({
      observations: z.array(marketMeasurement).min(2).max(3),
      factualClaims: z.array(factualClaim).max(0),
    }),
    abstention,
  ]),
});
const technicalAssessment = assessment.extend({
  observations: z.array(technicalMeasurement).min(2).max(5),
  factualClaims: z.array(factualClaim).max(0),
});
export const technicalResponse = z.strictObject({
  result: z.union([technicalAssessment, abstention]),
});
const technicalProposal = proposal.extend({
  observations: z.array(technicalMeasurement).min(2).max(5),
  factualClaims: z.array(factualClaim).max(0),
});
export const technicalSynthesis = z.strictObject({
  result: z.union([technicalProposal, abstention]),
});

// Keep abstention separate from a testable prediction of relative neutrality.
const stance = z.enum(["outperform", "underperform", "neutral"]);
const sessions = z.int().positive().max(365);
const eodAssessment = technicalAssessment.extend({ stance, horizonSessions: sessions });
const eodProposal = technicalProposal.extend({
  stance,
  prediction: proposal.shape.prediction.extend({
    timeframe: z.strictObject({ count: sessions, unit: z.literal("sessions") }),
  }),
});
export const eodResponse = z.strictObject({ result: z.union([eodAssessment, abstention]) });
export const eodSynthesis = z.strictObject({ result: z.union([eodProposal, abstention]) });
export type Assessment =
  z.infer<typeof assessment> | z.infer<typeof technicalAssessment> | z.infer<typeof eodAssessment>;
// All proposal variants use the common observation vocabulary in graph state.
// The EOD schema above requires and validates the narrower fields on both passes.
export type Proposal = z.infer<typeof proposal> & { stance?: z.infer<typeof stance> };
export type Abstention = z.infer<typeof abstention>;

type Evidence = Pick<Research, "symbol" | "cutoff" | "snapshot" | "followUpFindings" | "agent">;

// Each compact citation resolves to a fully attributed Quant measurement.
// Preserve full precision in state, round only the model's copy to six decimals.
export function marketFacts(measurements: readonly ModelMeasurement[]): Fact[] {
  return measurements.map(({ kind, value, id }) => ({
    kind,
    value: Number(value.toFixed(6)),
    evidenceIds: [id],
  }));
}

// Project only trusted structured tags. Headlines, document bodies, raw tool
// output and portfolio fields have no route into the prompt or the fact table.
export function factsFor(state: Evidence, supplements: readonly Supplement[]): Fact[] {
  const { previousClose, latest, article } = state.snapshot;
  if (
    !previousClose ||
    !latest ||
    previousClose.observedAt >= latest.observedAt ||
    !isEligible(state, previousClose) ||
    !isEligible(state, latest)
  )
    return [];
  if (state.snapshot.market) {
    if (!state.snapshot.market.aiAllowed) return [];
    const rows = authorizedMeasurements(
      state.snapshot.market,
      marketMeasurements(state.snapshot.market),
    );
    return marketFacts(state.agent?.technical ? technicalView(rows, state.agent.technical) : rows);
  }
  const facts: Fact[] = [
    {
      kind: "return_pct",
      value: ((latest.price - previousClose.price) / previousClose.price) * 100,
      evidenceIds: [previousClose.id, latest.id],
    },
  ];
  for (const item of [article, ...state.followUpFindings]) {
    if (
      item?.event === "contract_award" &&
      isEligible(state, item) &&
      inPriceWindow(state.snapshot, item)
    ) {
      // The timely event tag establishes a report, not independently confirmed terms.
      facts.push({ kind: item.event, value: "reported", evidenceIds: [item.id] });
    }
  }
  for (const item of supplements) {
    if (!eligibleSupplement(state, item)) continue;
    const evidenceIds = [item.id];
    if (item.kind === "disclosed_supplier") {
      facts.push({ kind: item.kind, value: item.supplier, evidenceIds });
    } else if (item.kind === "briefing_scheduled") {
      facts.push({ kind: item.kind, value: item.scheduledFor, evidenceIds });
    } else {
      facts.push({ kind: item.kind, value: item.value, evidenceIds });
    }
  }
  return facts;
}

function issue(field: string, reason: string, excerpt: string): ValidationIssue {
  return { field, reason, rule: reason, excerpt };
}

export function claimIssue(
  state: Evidence,
  supplements: readonly Supplement[],
  answer: Assessment | Proposal | Abstention,
): ValidationIssue | null {
  const ids = new Set<string>();
  if (state.snapshot.market) {
    // A company event cannot be inferred from technical evidence. Disallow
    // common event assertions, including speculative ones in alternatives.
    const gaps = answer.missingInformation.filter(
      (text) =>
        !/^(?:(?:need|missing|no|lack of) )?(?:timely |issuer |company |independent )*(?:news|filings?|earnings|guidance|announcements?)(?: to (?:assess|explain) the move| (?:is|are) unavailable)?[.]?$/i.test(
          text,
        ),
    );
    const event =
      /\b(?:earnings|guidance|dividends?|buybacks?|mergers?|acquisitions?|takeovers?|lawsuits?|upgrades?|downgrades?|recalls?|launch(?:es|ed)?|contract (?:wins?|awards?)|resign\w*|departures?|ceo|cfo|announc\w+|filings?|insiders?|layoffs?|regulatory approval|analyst ratings?|product releases?|order flows?|fund flows?|short squeeze|stock split|profit warnings?|beat estimates|reported results)\b/iu;
    // Use only schema field names in diagnostics. Never return a text fragment.
    for (const [field, value] of Object.entries({ ...answer, missingInformation: gaps })) {
      const text = JSON.stringify(value)
        .normalize("NFKC")
        .replace(/\p{Cf}/gu, "");
      if (event.test(text)) return issue(field, "unsupported_catalyst", "[company event]");
    }
  }
  if (answer.kind === "abstain") return proseIssue(answer, ids);
  const facts = factsFor(state, supplements);
  const total = answer.observations.length + answer.factualClaims.length;
  if (total < (answer.kind === "hypothesis" ? 2 : 1)) {
    return issue("observations", "insufficient_support", "[too few distinct facts]");
  }
  // Check the entire tuple before interpreting any prose references. A
  // genuine ID cannot support a different metric, value or price ordering.
  for (const group of ["observations", "factualClaims"] as const) {
    for (const [index, item] of answer[group].entries()) {
      const field = group + "[" + index + "]";
      if (!facts.some((candidate) => isDeepStrictEqual(candidate, item))) {
        return issue(field, "unsupported_observation", item.kind);
      }
      for (const id of item.evidenceIds) {
        if (ids.has(id)) return issue(field + ".evidenceIds", "duplicate_observation", item.kind);
        ids.add(id);
      }
    }
  }
  const proseError = proseIssue(answer, ids);
  if (proseError) return proseError;
  if (
    (answer.kind === "hypothesis" || state.snapshot.market) &&
    !answer.observations.some((item) => item.kind === "return_pct")
  )
    return issue("observations", "missing_price_anchor", "[missing return_pct]");
  if (
    "stance" in answer &&
    (!answer.observations.some((item) => item.kind.startsWith("relative_to_spy_")) ||
      (answer.kind === "hypothesis" && !answer.securities.includes("SPY")))
  )
    return issue("observations", "missing_relative_support", "[missing benchmark comparison]");
  if (answer.kind === "assessment") return null;
  const cited = answer.inference.evidenceIds;
  if (
    ids.size !== cited.length ||
    new Set(cited).size !== ids.size ||
    cited.some((id) => !ids.has(id))
  ) {
    return issue("inference.evidenceIds", "unsupported_citation", "[citation set mismatch]");
  }
  const symbols = new Set([state.symbol]);
  if (state.snapshot.market && answer.observations.some((item) => item.kind.includes("spy_")))
    symbols.add("SPY");
  for (const item of answer.factualClaims) {
    if (item.kind === "disclosed_supplier" && item.value) symbols.add(item.value);
  }
  if (
    !answer.securities.includes(state.symbol) ||
    answer.securities.some((ticker) => !symbols.has(ticker))
  ) {
    return issue("securities", "unsupported_security", "[unverified ticker]");
  }
  return null;
}

export type ModelReview = {
  status: "rejected" | "abstained" | "fallback" | "review_required";
  reason: string;
  checkedIds: string[];
  requiresReview: string[];
};

export function reviewModel(state: Research, verdict: Research["verdict"]): ModelReview {
  const agent = state.agent!;
  const checkedIds = [...verdict.checkedIds];
  const reject = (reason: string): ModelReview => ({
    status: "rejected",
    reason,
    checkedIds,
    requiresReview: [],
  });
  if (verdict.status === "rejected") return reject("invalid_baseline");
  const market = state.snapshot.market;
  if (market && (agent.assessment || agent.lookup || agent.supplements.length))
    return reject("invalid_tool_evidence");
  if (agent.technical) {
    if (
      !market ||
      !technicalCapture(market) ||
      agent.technical.reads.length !== state.researchAttempts ||
      state.researchAttempts > state.maxResearchAttempts ||
      !validReads(authorizedMeasurements(market, marketMeasurements(market)), agent.technical)
    )
      return reject("invalid_tool_evidence");
    if (
      agent.technicalAssessment &&
      !(market.eligibility === "current_only" ? eodAssessment : technicalAssessment).safeParse(
        agent.technicalAssessment,
      ).success
    )
      return reject("invalid_output");
    if (agent.result?.kind === "hypothesis" && !agent.technicalAssessment)
      return reject("missing_technical_assessment");
  } else if (agent.technicalAssessment || technicalCapture(market)) {
    return reject("invalid_tool_evidence");
  }
  const schema = agent.technical
    ? market?.eligibility === "current_only"
      ? eodSynthesis
      : technicalSynthesis
    : market
      ? marketResponse
      : responses.synthesis;
  if (
    (agent.assessment && !assessment.safeParse(agent.assessment).success) ||
    (agent.result && !schema.safeParse({ result: agent.result }).success)
  ) {
    return reject("invalid_output");
  }
  for (const item of agent.supplements) {
    if (!eligibleSupplement(state, item) || checkedIds.includes(item.id))
      return reject("invalid_tool_evidence");
    checkedIds.push(item.id);
  }
  for (const answer of [agent.assessment, agent.technicalAssessment, agent.result]) {
    if (!answer) continue;
    const issue = claimIssue(state, agent.supplements, answer);
    if (issue) return reject(issue.reason);
  }
  if (agent.failure) {
    return { status: "fallback", reason: agent.failure, checkedIds, requiresReview: [] };
  }
  if (agent.result?.kind !== "hypothesis") {
    return {
      status: "abstained",
      reason:
        state.terminationReason === "missing_prices" ? "missing_prices" : "insufficient_evidence",
      checkedIds,
      requiresReview: [],
    };
  }
  return {
    status: "review_required",
    reason: "observations_matched",
    checkedIds,
    requiresReview: [
      ...(agent.technicalAssessment ? ["technical_interpretation"] : []),
      ...(state.snapshot.market ? [] : ["catalyst_interpretation"]),
      "title",
      "category",
      "inference",
      "prediction",
      "counterarguments",
      "missingInformation",
      "invalidationConditions",
      "risks",
    ],
  };
}

import { inPriceWindow, isEligible } from "./evidence";
import { snapshotIds, type Research, type Run, type Snapshot } from "./state";

// The raw fixture stays outside the graph. Only eligible versions enter state.
export function loadSnapshot(
  run: Run,
  fixture: Snapshot,
): Pick<Research, "snapshot" | "researchAttempts" | "maxResearchAttempts" | "followUpFindings"> {
  function eligible<T extends NonNullable<Snapshot[keyof Snapshot]>>(item: T | null) {
    return item && isEligible(run, item) ? item : null;
  }

  const snapshot = Object.freeze({
    previousClose: eligible(fixture.previousClose),
    latest: eligible(fixture.latest),
    article: eligible(fixture.article),
  });
  const ids = snapshotIds(snapshot);
  if (new Set(ids).size !== ids.length) throw new Error("Ambiguous evidence IDs");
  // This runs once per invocation. The compiled graph owns no mutable budget.
  return { snapshot, researchAttempts: 0, maxResearchAttempts: 1, followUpFindings: [] };
}

export async function quant({
  snapshot,
}: Pick<Research, "snapshot">): Promise<Pick<Research, "quant">> {
  const { previousClose, latest } = snapshot;
  if (!previousClose || !latest || previousClose.observedAt >= latest.observedAt) {
    return { quant: { observation: null } };
  }
  return {
    quant: {
      observation: {
        returnPct: ((latest.price - previousClose.price) / previousClose.price) * 100,
        evidenceIds: [previousClose.id, latest.id],
      },
    },
  };
}

export async function catalyst({
  snapshot,
}: Pick<Research, "snapshot">): Promise<Pick<Research, "catalyst">> {
  const { article } = snapshot;
  // The fixture supplies an event tag. A headline alone cannot establish a cause.
  const candidate =
    article?.event === "contract_award" ? { event: article.event, evidenceId: article.id } : null;
  return { catalyst: { candidate } };
}

type Findings = Pick<Research, "quant" | "catalyst" | "snapshot" | "followUpFindings">;

function selectCandidate({ snapshot, catalyst, followUpFindings }: Findings) {
  if (catalyst.candidate && snapshot.article && inPriceWindow(snapshot, snapshot.article)) {
    return catalyst.candidate;
  }
  const match = followUpFindings[0];
  return match?.event === "contract_award" ? { event: match.event, evidenceId: match.id } : null;
}

export function supervise(
  state: Findings & Pick<Research, "researchAttempts" | "maxResearchAttempts">,
): Pick<Research, "researchDecision" | "missingEvidence" | "terminationReason"> {
  // A news lookup cannot supply missing prices. Stop searching and preserve the gap.
  if (!state.quant.observation) {
    return {
      researchDecision: "synthesize",
      missingEvidence: "prices",
      terminationReason: "missing_prices",
    };
  }
  // Check for a match BEFORE checking the budget. The last attempt can succeed.
  if (selectCandidate(state)) {
    return {
      researchDecision: "synthesize",
      missingEvidence: null,
      terminationReason: state.researchAttempts === 0 ? "snapshot_match" : "follow_up_match",
    };
  }
  if (state.researchAttempts < state.maxResearchAttempts) {
    return { researchDecision: "follow_up", missingEvidence: "news", terminationReason: null };
  }
  return {
    researchDecision: "synthesize",
    missingEvidence: "news",
    terminationReason: "budget_exhausted",
  };
}

export function synthesize(state: Findings): Pick<Research, "hypothesis"> {
  const { observation } = state.quant;
  const candidate = observation ? selectCandidate(state) : null;
  return {
    hypothesis: {
      observation,
      candidate,
      inference:
        candidate && observation && observation.returnPct > 0 ? "possible_positive_reaction" : null,
      cause: "unknown",
    },
  };
}

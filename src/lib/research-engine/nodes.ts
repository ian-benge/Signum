import { snapshotIds, type Research, type Run, type Snapshot } from "./state";

// The raw fixture stays outside the graph. Only eligible versions enter state.
export function loadSnapshot(run: Run, fixture: Snapshot): Pick<Research, "snapshot"> {
  function eligible<T extends NonNullable<Snapshot[keyof Snapshot]>>(item: T | null) {
    if (!item?.availableAt || item.symbol !== run.symbol) return null;
    const eventAt = "publishedAt" in item ? item.publishedAt : item.observedAt;
    return eventAt <= item.availableAt && item.availableAt <= run.cutoff ? item : null;
  }

  const snapshot = {
    previousClose: eligible(fixture.previousClose),
    latest: eligible(fixture.latest),
    article: eligible(fixture.article),
  };
  const ids = snapshotIds(snapshot);
  if (new Set(ids).size !== ids.length) throw new Error("Ambiguous evidence IDs");
  return { snapshot };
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

export function synthesize({
  quant,
  catalyst,
  snapshot,
}: Pick<Research, "quant" | "catalyst" | "snapshot">): Pick<Research, "hypothesis"> {
  const { observation } = quant;
  const { previousClose, latest, article } = snapshot;
  const candidate =
    observation &&
    previousClose &&
    latest &&
    article &&
    previousClose.observedAt < article.publishedAt &&
    article.publishedAt <= latest.observedAt
      ? catalyst.candidate
      : null;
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

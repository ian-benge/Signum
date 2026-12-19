import { inPriceWindow, isEligible } from "./evidence";
import { ArticleSchema, snapshotIds, type Article, type Research, type Run } from "./state";

// Parse private, frozen copies. A malformed row cannot hide a different valid hit.
export function createNewsSearch(fixture: readonly Article[]) {
  const index: Article[] = [];
  for (const row of fixture) {
    const parsed = ArticleSchema.safeParse(row);
    if (parsed.success) index.push(parsed.data);
  }
  // This simulated index searches by publication time. The caller must still
  // check when Signum first had access to each result.
  return ({ symbol, cutoff }: Run) =>
    index.filter((row) => row.symbol === symbol && row.publishedAt <= cutoff);
}

export function followUp(
  {
    symbol,
    cutoff,
    snapshot,
    researchAttempts,
    maxResearchAttempts,
  }: Pick<Research, "symbol" | "cutoff" | "snapshot" | "researchAttempts" | "maxResearchAttempts">,
  search: ReturnType<typeof createNewsSearch>,
): Pick<Research, "researchAttempts" | "followUpFindings"> {
  if (researchAttempts >= maxResearchAttempts) throw new Error("Research budget exhausted");
  const seen = new Set(snapshotIds(snapshot));
  const run = { symbol, cutoff };
  const followUpFindings = search(run).filter((article) => {
    if (
      !isEligible(run, article) ||
      seen.has(article.id) ||
      article.event !== "contract_award" ||
      !inPriceWindow(snapshot, article)
    ) {
      return false;
    }
    seen.add(article.id);
    return true;
  });
  // Even an empty search spends the sole attempt. Only accepted rows enter state.
  return { researchAttempts: 1, followUpFindings: Object.freeze(followUpFindings) };
}

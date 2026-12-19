import type { EarningsReaction } from "@/lib/market-data/earnings/reaction-window";
import { cn } from "@/lib/utils/cn";
import { formatSignedPercent, formatMarketTime } from "@/lib/utils/format";

export function EarningsReactionValue({
  reaction,
}: {
  reaction: EarningsReaction;
}) {
  const status =
    reaction.state === "closed"
      ? "Close"
      : reaction.state === "live"
        ? "Live"
        : "Delayed";
  const timing =
    reaction.session === "amc"
      ? "After close"
      : reaction.session === "bmo"
        ? "Before open"
        : "During session";
  return (
    <span
      className="inline-flex items-baseline gap-1 whitespace-nowrap font-mono tabular-nums"
      title={
        timing +
        " · Change from the prior regular close through " +
        reaction.date +
        (reaction.asOf ? " at " + formatMarketTime(reaction.asOf) : " close")
      }
    >
      <span className="text-[10px] text-[var(--ib-text-muted)]">{status}</span>
      <strong
        className={cn(
          reaction.percent > 0 && "text-[var(--market-positive)]",
          reaction.percent < 0 && "text-[var(--market-negative)]",
        )}
      >
        {formatSignedPercent(reaction.percent, 2)}
      </strong>
    </span>
  );
}

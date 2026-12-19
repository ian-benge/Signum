"use client";

import type { ReactNode } from "react";
import { marketPulseRegimeTone, type MarketPulseResult } from "@/lib/market-data/market-pulse";
import { cn } from "@/lib/utils/cn";

const LABELS = ["Risk-Off", "Defensive", "Mixed", "Constructive", "Risk-On"];

export function RegimeSpectrum({ result, children }: { result: MarketPulseResult; children: ReactNode }) {
  const score = result.score;
  const scoreColor = `var(--market-${marketPulseRegimeTone(result.regime)})`;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 pb-3 pt-3 sm:px-4 sm:pb-4 sm:pt-3">
      {children}
      <div className="relative pt-7" aria-label={score == null ? "Market Pulse score unavailable" : `Market Pulse score ${score} out of 100, ${result.regime}`}>
        <div className="grid h-2 grid-cols-5 overflow-hidden rounded-full border border-[var(--ib-border-strong)]">
          {LABELS.map((label, index) => (
            <span
              key={label}
              className={cn(
                "border-r border-[var(--ib-border-strong)] last:border-r-0",
                index === 2
                  ? "bg-[var(--ib-surface-3)]"
                  : index < 2
                    ? "bg-[color-mix(in_oklab,var(--market-negative)_22%,var(--ib-surface-2))]"
                    : "bg-[color-mix(in_oklab,var(--market-positive)_22%,var(--ib-surface-2))]",
              )}
            />
          ))}
        </div>
        {score != null ? (
          <div className="absolute top-0 -translate-x-1/2" style={{ left: `${score}%` }}>
            <span
              className="block rounded-[3px] border bg-[var(--ib-surface-3)] px-1.5 py-0.5 font-mono text-[11px] font-semibold"
              style={{ color: scoreColor, borderColor: `color-mix(in oklab, ${scoreColor} 50%, var(--ib-border-subtle))` }}
            >
              {score}
            </span>
            <span className="mx-auto block h-5 w-px" style={{ backgroundColor: scoreColor }} />
          </div>
        ) : null}
        <div className="mt-1.5 grid grid-cols-5 gap-1 max-[399px]:grid-cols-[1fr_1.1fr_0.8fr_1.45fr_1fr]">
          {LABELS.map((label) => (
            <span key={label} className="text-center font-mono text-[8px] leading-3 text-[var(--ib-text-muted)] sm:text-[9px]">
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

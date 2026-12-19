"use client";

import { cn } from "@/lib/utils/cn";

const JUMPS = [
  { href: "#book-impact", label: "Book" },
  { href: "#desk-intelligence", label: "Desk" },
  { href: "#market-pulse", label: "Pulse" },
  { href: "#daily-movers", label: "Movers" },
  { href: "#sector-heatmap", label: "Heatmap" },
  { href: "#market-rotation", label: "Rotation" },
  { href: "#watchlist", label: "Coverage" },
  { href: "#material-news", label: "News" },
  { href: "#fedwatch", label: "FedWatch" },
  { href: "#earnings-calendar", label: "Earnings" },
  { href: "#catalyst-calendar", label: "Catalysts" },
] as const;

export function OverviewJumpRail({ className }: { className?: string }) {
  return (
    <nav
      aria-label="Overview sections"
      className={cn(
        "flex min-h-8 min-w-0 items-center rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] px-1.5",
        className,
      )}
    >
      <select
        aria-label="Jump to dashboard section"
        className="h-10 w-full bg-[var(--ib-surface-1)] px-2 text-xs font-medium min-[850px]:hidden"
        value=""
        onChange={(event) => {
          const target = event.target.value;
          if (target) window.location.hash = target;
        }}
      >
        <option value="" disabled>
          Jump to section
        </option>
        {JUMPS.map(({ href, label }) => (
          <option key={href} value={href}>
            {label}
          </option>
        ))}
      </select>
      <span className="hidden shrink-0 px-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ib-text-muted)] min-[850px]:inline">
        Jump
      </span>
      <ul className="hidden min-w-0 flex-1 flex-wrap items-center gap-0.5 min-[850px]:flex">
        {JUMPS.map(({ href, label }) => (
          <li key={href}>
            <a
              href={href}
              className="inline-flex h-7 items-center rounded-[3px] px-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--ib-text-secondary)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)] xl:px-2"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

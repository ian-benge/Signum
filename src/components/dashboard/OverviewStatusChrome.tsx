import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { AttentionStrip } from "@/components/dashboard/AttentionStrip";
import { OverviewJumpRail } from "@/components/dashboard/OverviewJumpRail";
import { ClientMarketTime } from "@/components/ui/ClientMarketTime";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusIndicator, type StatusKind } from "@/components/ui/StatusIndicator";
import type { AttentionItem } from "@/lib/market-data/overview-attention";

function dataTrustKind(latencyClass?: string | null): StatusKind {
  if (latencyClass === "mock") return "mock";
  if (latencyClass === "stale") return "stale";
  if (latencyClass === "realtime") return "realtime";
  if (latencyClass?.includes("delayed")) return "delayed";
  if (latencyClass === "unavailable") return "unavailable";
  return "neutral";
}

const sessionLabels = new Map([
  ["regular", "Regular session"],
  ["premarket", "Premarket"],
  ["afterhours", "After-hours"],
  ["closed", "Market closed"],
]);

export function OverviewStatusChrome({
  asOf,
  session,
  coverageLabel,
  latencyClass,
  licenseWarning,
  refreshError,
  items,
  onSelectSymbol,
  children,
}: {
  asOf: string;
  session?: string | null;
  coverageLabel?: string | null;
  latencyClass?: string | null;
  licenseWarning?: string | null;
  refreshError?: string | null;
  items: AttentionItem[];
  onSelectSymbol?: (ticker: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <PageHeader
        compact
        title="Market Overview"
        titleAside={
          <div
            role="group"
            aria-label="Data trust"
            className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--ib-text-muted)]"
          >
            <StatusIndicator kind={dataTrustKind(latencyClass)} label={coverageLabel ?? "Unknown coverage"} />
            <span className="tabular-nums">
              {latencyClass === "unavailable" ? (
                "Market update time unavailable"
              ) : (
                <>Updated <ClientMarketTime value={asOf} seconds /></>
              )}
            </span>
            <span>{sessionLabels.get(session ?? "") ?? "Market session unavailable"}</span>
          </div>
        }
      />
      {children}
      {[refreshError, licenseWarning].filter(Boolean).map((message) => (
        <p
          key={message}
          className="flex items-start gap-2 text-xs text-[var(--state-warning)]"
        >
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {message}
        </p>
      ))}
      {items.length > 0 ? (
        <div className="bg-[var(--ib-canvas)] lg:sticky lg:top-11 lg:z-20">
          <AttentionStrip items={items} onSelectSymbol={onSelectSymbol} />
        </div>
      ) : null}
      <OverviewJumpRail />
    </div>
  );
}

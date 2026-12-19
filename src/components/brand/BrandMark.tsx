import { SignumMark } from "@/components/brand/SignumMark";
import { cn } from "@/lib/utils/cn";

const LOGO_WIDTH = {
  sm: { full: 120, compact: 28 },
  lg: { full: 154, compact: 36 },
} as const;

export function BrandMark({
  compact = false,
  size = "sm",
  subtitle,
  className,
}: {
  compact?: boolean;
  size?: keyof typeof LOGO_WIDTH;
  subtitle?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex min-w-0 flex-col items-start gap-1.5 text-[var(--ib-text-primary)]", className)}
    >
      <SignumMark size={LOGO_WIDTH[size][compact ? "compact" : "full"]} wordmark={!compact} />
      {!compact && subtitle ? (
        <span className="text-xs leading-tight text-[var(--ib-text-muted)]">
          {subtitle}
        </span>
      ) : null}
    </span>
  );
}

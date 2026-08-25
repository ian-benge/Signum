import { SignumMark } from "@/components/brand/SignumMark";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils/cn";

const MARK_PX = {
  sm: 32,
  lg: 40,
} as const;

export function BrandMark({
  compact = false,
  size = "sm",
  subtitle = BRAND.tagline,
  className,
}: {
  compact?: boolean;
  size?: keyof typeof MARK_PX;
  subtitle?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex min-w-0 items-center gap-2.5", className)}
      aria-label={BRAND.name}
    >
      <SignumMark size={MARK_PX[size]} decorative />
      {!compact ? (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-semibold tracking-[-0.02em] text-[var(--ib-text-primary)]">
            {BRAND.name}
          </span>
          <span className="block truncate font-mono text-[9px] tracking-[0.04em] text-[var(--ib-text-muted)]">
            {subtitle}
          </span>
        </span>
      ) : null}
    </span>
  );
}

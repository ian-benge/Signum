import { BRAND, BRAND_COLORS } from "@/lib/brand";
import { cn } from "@/lib/utils/cn";

type SignumMarkProps = {
  size?: number;
  className?: string;
  title?: string;
  fill?: string;
  accent?: string;
  tick?: string;
  decorative?: boolean;
};

/**
 * Geometric mark: an aperture isolating a single vertical indication.
 * Reads as signal detection / filtering — not a monogram, chart, or Roman device.
 */
export function SignumMark({
  size = 32,
  className,
  title = BRAND.name,
  fill = "var(--signum-800)",
  accent = "var(--signum-accent)",
  tick = "var(--ib-text-primary)",
  decorative = false,
}: SignumMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={cn("shrink-0", className)}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : title}
    >
      <rect width="32" height="32" rx="4" fill={fill} />
      <rect x="0" y="0" width="2.25" height="32" fill={accent} />
      <circle
        cx="17"
        cy="16"
        r="8"
        fill="none"
        stroke={accent}
        strokeWidth="1.75"
      />
      <path
        d="M17 9.25 V22.75"
        stroke={tick}
        strokeWidth="2"
        strokeLinecap="square"
      />
    </svg>
  );
}

/** Hex-only mark for ImageResponse / environments without CSS variables. */
export function SignumMarkStatic({
  size = 32,
  className,
  title = BRAND.name,
}: Pick<SignumMarkProps, "size" | "className" | "title">) {
  return (
    <SignumMark
      size={size}
      className={className}
      title={title}
      fill={BRAND_COLORS.markFill}
      accent={BRAND_COLORS.markAccent}
      tick={BRAND_COLORS.markTick}
    />
  );
}

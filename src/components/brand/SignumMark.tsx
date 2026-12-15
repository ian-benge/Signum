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

/** Two folded signals form the S, with the same geometry at favicon scale. */
export function SignumMark({
  size = 32,
  className,
  title = BRAND.name,
  fill = "var(--signum-800)",
  accent = "var(--signum-accent)",
  tick = "#fff",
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
      <rect width="32" height="32" rx="7" fill={fill} />
      <path d="M5 15 13 6h14l-4 5H15l-4 4Z" fill={accent} />
      <path d="M5 15h16l6 2H11Z" fill={tick} />
      <path d="M27 17 19 26H5l4-5h8l4-4Z" fill={tick} />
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

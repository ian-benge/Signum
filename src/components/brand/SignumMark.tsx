import { BRAND, SIGNUM_LETTERING_PATH, SIGNUM_SYMBOL_PATH } from "@/lib/brand";

export function SignumMark({
  size,
  wordmark = false,
  className,
  color = "currentColor",
}: {
  size: number;
  wordmark?: boolean;
  className?: string;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={wordmark ? Math.round(size * 14 / 96) : size}
      viewBox={wordmark ? "0 0 96 14" : "-1 -8.5 30 30"}
      className={className}
      role="img"
      aria-label={BRAND.name}
      fill="none"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={SIGNUM_SYMBOL_PATH} />
      {wordmark ? <path d={SIGNUM_LETTERING_PATH} /> : null}
    </svg>
  );
}

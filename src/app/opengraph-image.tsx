import { ImageResponse } from "next/og";
import { BRAND, BRAND_COLORS } from "@/lib/brand";

export const alt = `${BRAND.name} — ${BRAND.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          background: BRAND_COLORS.canvas,
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "space-between",
          padding: "72px 80px",
          width: "100%",
        }}
      >
        <div style={{ alignItems: "center", display: "flex", gap: 28 }}>
          <svg width="72" height="72" viewBox="0 0 32 32">
            <rect width="32" height="32" rx="4" fill={BRAND_COLORS.markFill} />
            <rect
              x="0"
              y="0"
              width="2.25"
              height="32"
              fill={BRAND_COLORS.markAccent}
            />
            <circle
              cx="17"
              cy="16"
              r="8"
              fill="none"
              stroke={BRAND_COLORS.markAccent}
              strokeWidth="1.75"
            />
            <path
              d="M17 9.25 V22.75"
              stroke={BRAND_COLORS.markTick}
              strokeWidth="2"
              strokeLinecap="square"
            />
          </svg>
          <div
            style={{
              color: BRAND_COLORS.ink,
              display: "flex",
              fontSize: 56,
              fontWeight: 600,
              letterSpacing: "-0.04em",
            }}
          >
            {BRAND.name}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div
            style={{
              color: BRAND_COLORS.markAccent,
              fontSize: 32,
              letterSpacing: "-0.02em",
            }}
          >
            {BRAND.tagline}
          </div>
          <div
            style={{
              color: BRAND_COLORS.muted,
              fontSize: 24,
              lineHeight: 1.4,
              maxWidth: 720,
            }}
          >
            {BRAND.shortDescription}
          </div>
        </div>
      </div>
    ),
    size,
  );
}

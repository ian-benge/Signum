import { ImageResponse } from "next/og";
import { BRAND_COLORS } from "@/lib/brand";

export const size = {
  width: 180,
  height: 180,
};

export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          alignItems: "center",
          background: BRAND_COLORS.canvas,
          display: "flex",
          height: "100%",
          justifyContent: "center",
          width: "100%",
        }}
      >
        <svg width="140" height="140" viewBox="0 0 32 32">
          <rect width="32" height="32" rx="5" fill={BRAND_COLORS.markFill} />
          <rect x="0" y="0" width="2.25" height="32" fill={BRAND_COLORS.markAccent} />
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
      </div>
    ),
    { ...size },
  );
}

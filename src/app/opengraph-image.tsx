import { SignumMark } from "@/components/brand/SignumMark";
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
          background: BRAND_COLORS.paper,
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "center",
          gap: 56,
          padding: "72px 80px",
          width: "100%",
        }}
      >
        <SignumMark size={360} wordmark color={BRAND_COLORS.ink} />
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div
            style={{
              color: BRAND_COLORS.ink,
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

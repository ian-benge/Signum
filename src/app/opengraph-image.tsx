import { SignumMarkStatic } from "@/components/brand/SignumMark";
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
          <SignumMarkStatic size={72} />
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

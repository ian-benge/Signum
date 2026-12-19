import { SignumMark } from "@/components/brand/SignumMark";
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
          background: BRAND_COLORS.paper,
          display: "flex",
          height: "100%",
          justifyContent: "center",
          width: "100%",
        }}
      >
        <SignumMark size={132} color={BRAND_COLORS.ink} />
      </div>
    ),
    { ...size },
  );
}

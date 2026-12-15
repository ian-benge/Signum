import { SignumMarkStatic } from "@/components/brand/SignumMark";
import { ImageResponse } from "next/og";
import { BRAND_COLORS } from "@/lib/brand";

export const size = {
  width: 64,
  height: 64,
};

export const contentType = "image/png";

export default function Icon() {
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
        <SignumMarkStatic size={48} />
      </div>
    ),
    { ...size },
  );
}

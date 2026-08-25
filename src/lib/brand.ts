/**
 * User-facing Signum identity. Infrastructure names (routes, env vars,
 * database identifiers, CSS surface prefixes, package name) stay as-is.
 */
export const BRAND = {
  name: "Signum",
  tagline: "See the signal.",
  description:
    "Private market intelligence that detects, connects, and clarifies the signals that move markets.",
  shortDescription: "Market intelligence, clarified.",
  emailFrom: "Signum <reports@example.com>",
  pdfFilenamePrefix: "Signum",
  healthService: "signum",
  aiAppTag: "app:signum",
} as const;

/** Hex values for PDF, favicon, and OG rendering (no CSS variables). */
export const BRAND_COLORS = {
  canvas: "#0b0a0c",
  markFill: "#6b1c32",
  markAccent: "#e0b0ba",
  markTick: "#f4f2f3",
  ink: "#f4f2f3",
  muted: "#8a8286",
} as const;

export function brandEmailFooterHtml(): string {
  return `<p style="color:#666;font-size:12px">${BRAND.name}</p>`;
}

export function brandEmailFrom(override?: string): string {
  return override ?? BRAND.emailFrom;
}

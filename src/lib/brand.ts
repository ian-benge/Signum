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
  canvas: "#101010",
  paper: "#f7f7f7",
  ink: "#121212",
  inverseInk: "#f7f7f7",
  muted: "#595959",
} as const;

// The three signal lines and uppercase lettering share the same baseline.
export const SIGNUM_SYMBOL_PATH = "M2 11h12 M13 6.5h4 M15 2h11";
export const SIGNUM_LETTERING_PATH = [
  "M39 3.5H34a2 2 0 0 0 0 4h3.5a2 2 0 0 1 0 4H32",
  "M43 3.5v8",
  "M56 3.5h-5a4 4 0 0 0 0 8h5v-4h-4.5",
  "M60 11.5v-8l8 8v-8",
  "M72 3.5v4.5a3.5 3.5 0 0 0 3.5 3.5h1A3.5 3.5 0 0 0 80 8V3.5",
  "M84 11.5v-8l5 5 5-5v8",
].join(" ");

export function brandEmailFooterHtml(): string {
  return `<p style="color:#666;font-size:12px">${BRAND.name}</p>`;
}

export function brandEmailFrom(override?: string): string {
  return override ?? BRAND.emailFrom;
}

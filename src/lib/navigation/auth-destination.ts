const AUTHENTICATED_DESTINATION_PATHS = [
  "/dashboard",
  "/news",
  "/scanner",
  "/archive",
  "/reports",
  "/watchlists",
  "/positions",
  "/proposals",
  "/admin",
  "/settings",
] as const;

const DESTINATION_BASE = "https://ib-market-data.invalid";

export function isAuthenticatedDestinationPath(pathname: string): boolean {
  return AUTHENTICATED_DESTINATION_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export function sanitizeAuthenticatedDestination(
  value: string | null | undefined,
): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return "/dashboard";
  }

  try {
    const parsed = new URL(value, DESTINATION_BASE);
    if (
      parsed.origin !== DESTINATION_BASE ||
      !isAuthenticatedDestinationPath(parsed.pathname)
    ) {
      return "/dashboard";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/dashboard";
  }
}

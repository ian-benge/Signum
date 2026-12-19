import { NextResponse, type NextRequest } from "next/server";
import {
  DEMO_ROLE_COOKIE,
  isDemoAuthEnabled,
  parseDemoRole,
} from "@/lib/auth/demo";
import {
  isAuthenticatedDestinationPath,
  sanitizeAuthenticatedDestination,
} from "@/lib/navigation/auth-destination";
import { updateSession } from "@/lib/supabase/middleware";
import {
  isBrokerageAction,
  isLiveRead,
  liveBrokerageAction,
  liveRead,
  localLiveEnabled,
} from "@/lib/dev/live-data";

/**
 * Next.js 16 file convention: `proxy` (replaces deprecated `middleware.ts`).
 * Protects authenticated app routes. Public: /login, /invite, /api/cron,
 * /api/health, /api/auth/demo, /api/brokerage/webhook, /denied
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isPublic =
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/invite") ||
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/api/health") ||
    pathname.startsWith("/api/brokerage/webhook") ||
    pathname.startsWith("/api/auth/demo") ||
    pathname.startsWith("/api/auth/invite") ||
    pathname.startsWith("/denied") ||
    pathname === "/";

  const isAppRoute =
    isAuthenticatedDestinationPath(pathname) || pathname.startsWith("/api/");

  const requestedDestination = sanitizeAuthenticatedDestination(
    `${pathname}${request.nextUrl.search}`,
  );

  if (isDemoAuthEnabled()) {
    const demoRole = parseDemoRole(
      request.cookies.get(DEMO_ROLE_COOKIE)?.value,
    );
    if (isAppRoute && !isPublic && !demoRole) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", requestedDestination);
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request });
  }

  const { response, user } = await updateSession(request);

  if (isAppRoute && !isPublic && !user) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", requestedDestination);
    return NextResponse.redirect(url);
  }

  if (localLiveEnabled() && user && pathname.startsWith("/api/")) {
    // Book impact uses the local implementation so it includes every book
    // even when the hosted release still serves the older single-book view.
    const bookImpact = pathname === "/api/dashboard" && request.nextUrl.searchParams.get("view") === "book";
    // Reconstruct longer ranges locally from the hosted bars until both releases match.
    const pulseHistory = pathname === "/api/market/pulse-history" &&
      (request.nextUrl.searchParams.get("range") ?? "1D") !== "1D";
    const newsSearch = pathname === "/api/news" &&
      request.nextUrl.searchParams.get("freshness") !== "cached" &&
      ["q", "query", "ticker"].some((key) => Boolean(request.nextUrl.searchParams.get(key)?.trim()));
    const brokerageAction = isBrokerageAction(request.method, pathname);
    const sectorDiscovery = request.method === "POST" && pathname === "/api/dashboard/sectors/discover";
    const deskResearch = request.method === "POST" && pathname === "/api/intel/research";
    const deleteBookOrAccount = request.method === "DELETE" &&
      /^\/api\/positions\/books\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\/brokerage-account)?$/i.test(pathname);
    if (brokerageAction || deleteBookOrAccount || sectorDiscovery || deskResearch) {
      const origin = request.headers.get("origin");
      if (origin && origin !== request.nextUrl.origin) {
        return NextResponse.json({ error: "This action must start in Signum." }, { status: 403 });
      }
    }
    // The local Positions handler reconciles hosted marks with archive state.
    if (brokerageAction || (!bookImpact && !pulseHistory && !newsSearch && pathname !== "/api/positions" && isLiveRead(request.method, pathname))) {
      try {
        const cookies = request.cookies.getAll();
        const upstream = brokerageAction
          ? await liveBrokerageAction(request, cookies)
          : await liveRead(pathname, request.nextUrl.searchParams, cookies, request.signal);
        const result = new NextResponse(upstream.body, {
          status: upstream.status,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private, no-store",
          },
        });
        const timing = upstream.headers.get("server-timing");
        if (timing) result.headers.set("Server-Timing", timing);
        for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
        return result;
      } catch {
        return NextResponse.json({
          error: brokerageAction
            ? "The brokerage service did not respond. Refresh Positions before retrying."
            : "Live data service unavailable.",
        }, { status: 502 });
      }
    }
    const manualBookWrite =
      deleteBookOrAccount ||
      (request.method === "POST" && ["/api/positions", "/api/positions/books"].includes(pathname)) ||
      (request.method === "PATCH" && /^\/api\/positions\/[a-f\d-]{36}$/i.test(pathname)) ||
      (request.method === "POST" && /^\/api\/positions\/[a-f\d-]{36}\/close$/i.test(pathname));
    if (!manualBookWrite && !sectorDiscovery && !deskResearch && !["GET", "HEAD", "OPTIONS"].includes(request.method) && !pathname.startsWith("/api/auth/")) {
      return NextResponse.json({ error: "This action is not available in local live mode." }, { status: 403 });
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

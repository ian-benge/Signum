import { getEnv, type Env } from "@/lib/env";

// This is not a configurable upstream: never send a session to a caller's URL.
const origin = "https://ibmarketdata.vercel.app";
const reads = new Set([
  "/api/brokerage",
  "/api/dashboard",
  "/api/market/bars",
  "/api/market/earnings",
  "/api/market/earnings/history",
  "/api/market/fedwatch",
  "/api/market/movers",
  "/api/market/pulse-history",
  "/api/market/quotes",
  "/api/market/status",
  "/api/market/watchlist",
  "/api/news",
  "/api/news/saved",
  "/api/intel/session",
  "/api/intel/move",
  "/api/intel/book-risk",
  "/api/positions",
  "/api/scanner",
  "/api/scanner/replay",
  "/api/sectors",
  "/api/watchlists",
]);

export function localLiveEnabled(env: Env = getEnv()) {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.SIGNUM_LOCAL_LIVE === "1" &&
    !env.DEMO_MODE &&
    !env.ALLOW_MOCK_PROVIDERS &&
    !!env.NEXT_PUBLIC_SUPABASE_URL &&
    !!env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(env.NEXT_PUBLIC_APP_URL).hostname,
    )
  );
}

export function isLiveRead(method: string, path: string) {
  return method === "GET" && reads.has(path);
}

export function isBrokerageAction(method: string, path: string) {
  if (
    /^\/api\/brokerage\/connections\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(
      path,
    )
  ) {
    return method === "DELETE" || method === "POST";
  }
  return (
    method === "POST" &&
    [
      "/api/brokerage/connect",
      "/api/brokerage/sync",
      "/api/brokerage/history",
    ].includes(path)
  );
}

type Cookie = { name: string; value: string };

// Only the signed-in user's project-specific Supabase cookie (including chunks)
// crosses this boundary. The hosted route still checks membership and permissions.
export async function liveRead(
  path: string,
  params: URLSearchParams,
  cookies: Cookie[],
  signal?: AbortSignal,
) {
  if (!isLiveRead("GET", path)) {
    throw new Error("Local live read not allowed.");
  }
  return hostedRequest(path, params, cookies, { signal });
}

export async function liveBrokerageAction(request: Request, cookies: Cookie[]) {
  const url = new URL(request.url);
  if (!isBrokerageAction(request.method, url.pathname)) {
    throw new Error("Local brokerage action not allowed.");
  }
  return hostedRequest(url.pathname, url.searchParams, cookies, {
    method: request.method,
    body: request.body ? await request.text() : undefined,
    signal: request.signal,
    timeoutMs: url.pathname === "/api/brokerage/history" ? 305_000 : 65_000,
  });
}

async function hostedRequest(
  path: string,
  params: URLSearchParams,
  cookies: Cookie[],
  options: {
    method?: string;
    body?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
) {
  const env = getEnv();
  if (!localLiveEnabled(env)) throw new Error("Local live mode is disabled.");
  const project = new URL(env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];
  const cookieName = `sb-${project}-auth-token`;
  const cookie = cookies
    .filter(
      ({ name }) =>
        name === cookieName ||
        (name.startsWith(cookieName + ".") &&
          /^\d+$/.test(name.slice(cookieName.length + 1))),
    )
    .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
    .join("; ");
  if (!cookie) throw new Error("Sign in locally to use live data.");

  const url = new URL(path, origin);
  url.search = params.toString();
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000);
  const headers = new Headers({ cookie, accept: "application/json" });
  if (options.body !== undefined)
    headers.set("Content-Type", "application/json");
  const result = await fetch(url, {
    method: options.method,
    body: options.body,
    headers,
    cache: "no-store",
    redirect: "error",
    signal: options.signal
      ? AbortSignal.any([timeout, options.signal])
      : timeout,
  });
  if (result.status === 504 && !result.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "The hosted request timed out." }, { status: 504 });
  }
  if (!result.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Live data service returned an unexpected response.");
  }
  return result;
}

import { cookies } from "next/headers";
import { liveRead } from "./live-data";

/** Keep initial server renders on the same source as subsequent browser polls. */
export async function liveSnapshot<T>(
  path: "/api/dashboard" | "/api/news" | "/api/positions" | "/api/watchlists" | "/api/market/bars",
  query: Record<string, string | null | undefined> = {},
  signal?: AbortSignal,
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value != null) params.set(key, value);
  }
  const response = await liveRead(path, params, (await cookies()).getAll(), signal);
  if (!response.ok)
    throw new Error(`Live data request failed (${response.status}).`);
  return response.json();
}

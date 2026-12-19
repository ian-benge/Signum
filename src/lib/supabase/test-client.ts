import { createClient } from "@supabase/supabase-js";

/** Exercise the real PostgREST query builder with an in-memory transport. */
export function testSupabase(
  respond: (table: string, params: URLSearchParams, init?: RequestInit) => Response | Promise<Response>,
) {
  return createClient("https://supabase.invalid", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        return respond(url.pathname.split("/").at(-1)!, url.searchParams, init);
      },
    },
  });
}

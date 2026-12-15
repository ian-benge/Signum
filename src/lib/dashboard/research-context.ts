import type { Env } from "@/lib/env";
import { loadDashboardCatalystCalendar } from "@/lib/market-data/catalyst-calendar-load";
import {
  getIntelligenceBundle,
  resetIntelligenceCache,
  type IntelligenceLoadOptions,
} from "@/lib/intelligence/service";
import type { IntelligenceBundle } from "@/lib/intelligence/types";
import type { NormalizedNewsItem } from "@/lib/providers/types";

const RESEARCH_TTL_MS = 5 * 60 * 1000;

export type DashboardResearch = {
  headlines: NormalizedNewsItem[];
  calendar: Awaited<ReturnType<typeof loadDashboardCatalystCalendar>>;
  fetchedAt: string;
  intelligence: IntelligenceBundle | null;
};

// Calendar data is common to the desk. Quote attribution and personal
// coverage are not: let the intelligence service bind those on every call.
let calendarCache: {
  expiresAt: number;
  value: Promise<DashboardResearch["calendar"]>;
} | null = null;

export function resetDashboardResearchCache() {
  calendarCache = null;
  resetIntelligenceCache();
}

function calendarForDesk(env: Env, force = false) {
  if (!force && calendarCache && calendarCache.expiresAt > Date.now()) {
    return calendarCache.value;
  }
  const value = loadDashboardCatalystCalendar(env).catch(() => {
    if (calendarCache?.value === value) calendarCache = null;
    return [];
  });
  calendarCache = { value, expiresAt: Date.now() + RESEARCH_TTL_MS };
  return value;
}

export async function getDashboardResearch(
  env: Env,
  options?: IntelligenceLoadOptions,
): Promise<DashboardResearch> {
  const now = new Date();
  const [intelligenceResult, calendarResult] = await Promise.allSettled([
    getIntelligenceBundle(env, options),
    calendarForDesk(env, options?.force),
  ]);

  const intelligence =
    intelligenceResult.status === "fulfilled" ? intelligenceResult.value : null;
  const calendar =
    calendarResult.status === "fulfilled" ? calendarResult.value : [];

  return {
    headlines: intelligence?.headlines ?? [],
    calendar,
    fetchedAt: intelligence?.fetchedAt ?? now.toISOString(),
    intelligence,
  };
}

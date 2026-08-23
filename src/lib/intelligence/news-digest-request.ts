import { EVENT_TYPES, type EventType } from "./types";

export type NewsDigestRequest = {
  query: string;
  tickers: string[];
  eventTypes: EventType[];
  themes: string[];
  materialOnly: boolean;
  window: string;
};

type NewsDigestRequestInput = {
  query?: string | null;
  tickers?: readonly string[] | null;
  eventTypes?: readonly string[] | null;
  themes?: readonly string[] | null;
  materialOnly?: boolean | null;
  window?: string | null;
};

function normalizedText(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? "";
}

function unique<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values.filter(Boolean))];
}

export function normalizeNewsDigestRequest(
  input: NewsDigestRequestInput,
): NewsDigestRequest {
  const tickers = unique(
    (input.tickers ?? [])
      .map((ticker) => normalizedText(ticker).toUpperCase())
      .filter((ticker) => /^[A-Z0-9.-]{1,16}$/.test(ticker)),
  );
  const eventTypes = unique(
    (input.eventTypes ?? [])
      .map((eventType) => normalizedText(eventType).toLowerCase())
      .filter((eventType): eventType is EventType =>
        (EVENT_TYPES as readonly string[]).includes(eventType),
      ),
  );
  const themes = unique(
    (input.themes ?? [])
      .map((theme) => normalizedText(theme).toLowerCase())
      .filter(Boolean),
  );

  return {
    query: normalizedText(input.query),
    tickers,
    eventTypes,
    themes,
    materialOnly: input.materialOnly === true,
    window: normalizedText(input.window).toLowerCase(),
  };
}

function splitParamValues(params: URLSearchParams, key: string): string[] {
  return params
    .getAll(key)
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

export function newsDigestRequestFromSearchParams(
  params: URLSearchParams,
): NewsDigestRequest {
  return normalizeNewsDigestRequest({
    query: params.get("q") ?? params.get("query"),
    tickers: splitParamValues(params, "ticker"),
    eventTypes: splitParamValues(params, "type"),
    themes: splitParamValues(params, "theme"),
    materialOnly: params.get("material") === "1",
    window: params.get("window"),
  });
}

export function newsDigestRequestToSearchParams(
  input: NewsDigestRequestInput,
): URLSearchParams {
  const request = normalizeNewsDigestRequest(input);
  const params = new URLSearchParams();
  if (request.query) params.set("q", request.query);
  if (request.tickers.length) params.set("ticker", request.tickers.join(","));
  if (request.eventTypes.length)
    params.set("type", request.eventTypes.join(","));
  if (request.themes.length) params.set("theme", request.themes.join(","));
  if (request.materialOnly) params.set("material", "1");
  if (request.window) params.set("window", request.window);
  return params;
}

/** Stable, semantic identity for cache partitioning; order and casing are irrelevant. */
export function newsDigestRequestIdentity(input: NewsDigestRequestInput) {
  const request = normalizeNewsDigestRequest(input);
  return {
    query: request.query.toLowerCase(),
    tickers: [...request.tickers].sort(),
    eventTypes: [...request.eventTypes].sort(),
    themes: [...request.themes].sort(),
    materialOnly: request.materialOnly,
    window: request.window,
  };
}

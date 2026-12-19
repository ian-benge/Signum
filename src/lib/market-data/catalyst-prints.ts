import type { NormalizedCalendarEvent } from "@/lib/providers/types";

const scales: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

export function calendarPrint(
  value: NormalizedCalendarEvent["actual"],
  units = "",
) {
  const text = String(value ?? "")
    .trim()
    .replace("−", "-");
  if (!text || /^(?:[-—–]|n\/a|&nbsp;)$/i.test(text)) return null;
  const match =
    /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([KMBT%]?)$/i.exec(text);
  if (!match) return { text, value: null, unit: null };
  const suffix = match[2] || units.trim();
  const scale = scales[suffix.toUpperCase()];
  const number = Number(match[1].replaceAll(",", "")) * (scale ?? 1);
  return {
    text: match[1] + (suffix.length > 1 ? " " : "") + suffix,
    value: Number.isFinite(number) ? number : null,
    unit: scale ? "" : suffix,
  };
}

export function catalystFigures(event: NormalizedCalendarEvent, now: number) {
  const estimate = calendarPrint(event.consensus, event.units);
  const actual =
    Date.parse(event.scheduledAt) <= now
      ? calendarPrint(event.actual, event.units)
      : null;
  return {
    actual: actual?.text,
    estimate: estimate?.text,
  };
}

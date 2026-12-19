"use client";

import { Clock3 } from "lucide-react";
import { useEffect, useState } from "react";
import { MARKET_TIME_ZONE } from "@/lib/utils/format";

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: MARKET_TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Desk time is deliberately separate from the snapshot's as-of time. */
export function DeskClock() {
  const [now, setNow] = useState<Date>();
  useEffect(() => {
    let timer: number;
    function tick() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const date = new Date();
      setNow(date);
      timer = window.setTimeout(tick, 1_000 - (date.getTime() % 1_000));
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      document.removeEventListener("visibilitychange", tick);
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <time
      dateTime={now?.toISOString()}
      title="Desk clock · America/Chicago"
      className="hidden w-[13rem] items-center justify-end gap-2 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--ib-text-secondary)] md:flex"
    >
      <Clock3 aria-hidden className="size-3.5 text-[var(--ib-text-muted)]" />
      {now ? `${clock.format(now)} CT` : "America/Chicago"}
    </time>
  );
}

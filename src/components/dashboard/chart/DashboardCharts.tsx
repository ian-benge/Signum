"use client";

import dynamic from "next/dynamic";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { TickerPreview, type PreviewCache } from "./TickerPreview";
import type { PreviewQuote } from "./preview-quote";
import type { PulseHistoryRange } from "@/lib/market-data/pulse-history";
import type { usePulseHistory } from "../market-pulse/PulseHistoryChart";

const MarketChart = dynamic(
  () => import("../MarketChart").then((module) => module.MarketChart),
  {
    ssr: false,
    loading: () => (
      <p className="p-6 text-sm" role="status">
        Opening chart…
      </p>
    ),
  },
);

type ChartProps = {
  mode: "mock" | "provider" | "unavailable";
  asOf: string;
  coverageLabel: string | null;
  marketSession?: string | null;
};
type Target = {
  anchor: HTMLElement;
  symbol: string;
  range?: PulseHistoryRange;
};
type ExpandedTarget = {
  anchor?: HTMLElement;
  symbol: string;
  range?: PulseHistoryRange;
};

const PreviewContext = createContext<{
  mode: ChartProps["mode"];
  quoteForPreview?: (symbol: string) => PreviewQuote;
  cache: PreviewCache;
  expand: (target: Target) => void;
} | null>(null);

export function PulseCharts({
  range,
  history,
}: {
  range: PulseHistoryRange;
  history: ReturnType<typeof usePulseHistory>;
}) {
  const charts = useContext(PreviewContext);
  if (!charts) return null;
  return (
    <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">
      {(["SPY", "QQQ"] as const).map((symbol) => (
        <TickerPreview
          key={charts.mode + symbol + range}
          period={
            range === "1D"
              ? undefined
              : {
                  range,
                  data: history.benchmarks?.[symbol],
                  loading: history.loading,
                  failed: history.failed,
                  mock: history.mock,
                }
          }
          symbol={symbol}
          mode={charts.mode}
          quote={charts.quoteForPreview?.(symbol)}
          cache={charts.cache}
          onExpand={(event) =>
            charts.expand({ symbol, anchor: event.currentTarget, range })
          }
        />
      ))}
    </div>
  );
}

function chartAnchor(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLElement>("[data-chart-symbol]")
    : null;
}

function ExpandedChart({
  target,
  close,
  chart,
}: {
  target: ExpandedTarget;
  close: () => void;
  chart: ChartProps;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [symbol, setSymbol] = useState(target.symbol);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={`${symbol} price chart`}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="fixed inset-0 m-auto max-h-[94dvh] w-[calc(100%-1.5rem)] max-w-6xl overflow-y-auto overscroll-contain rounded-lg border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] p-0 text-[var(--ib-text-primary)] shadow-[var(--shadow-float)] backdrop:bg-black/65"
    >
      <MarketChart
        {...chart}
        initialSeries={{}}
        initialSymbol={target.symbol}
        initialRange={target.range}
        symbol={symbol}
        onSymbolChange={setSymbol}
        onClose={close}
      />
    </dialog>
  );
}

/** One delegated preview for the whole overview, including clipped tables and the fixed tape. */
export function DashboardCharts({
  children,
  initialChart,
  quoteForPreview,
  ...chart
}: ChartProps & {
  children: ReactNode;
  initialChart?: string;
  quoteForPreview?: (symbol: string) => PreviewQuote;
}) {
  const [preview, setPreview] = useState<Target | null>(null);
  const [expanded, setExpanded] = useState<ExpandedTarget | null>(
    initialChart ? { symbol: initialChart } : null,
  );
  const [cache] = useState<PreviewCache>(() => new Map());
  const popup = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const restoringFocus = useRef(false);

  function cancelTimer() {
    window.clearTimeout(timer.current);
  }
  function hide() {
    cancelTimer();
    setPreview(null);
  }
  function leave() {
    cancelTimer();
    timer.current = window.setTimeout(hide, 200);
  }
  function show(anchor: HTMLElement, delay: number) {
    cancelTimer();
    const symbol = anchor.dataset.chartSymbol?.trim().toUpperCase();
    if (!symbol || expanded || !/^[A-Z0-9.-]{1,16}$/.test(symbol)) return;
    timer.current = window.setTimeout(() => {
      if (anchor.isConnected) setPreview({ anchor, symbol });
    }, delay);
  }
  function expand(target: Target) {
    hide();
    setExpanded(target);
  }
  function restore(anchor: HTMLElement) {
    restoringFocus.current = true;
    anchor.focus({ preventScroll: true });
    restoringFocus.current = false;
  }

  useEffect(() => () => cancelTimer(), []);

  useEffect(() => {
    if (!preview) return;
    const anchor = preview.anchor;
    function dismiss(event?: Event) {
      if (event?.type === "scroll") {
        if (
          event.target instanceof Node &&
          popup.current?.contains(event.target)
        )
          return;
        const rect = anchor.getBoundingClientRect();
        const inView =
          rect.bottom > 0 &&
          rect.top < window.innerHeight &&
          rect.right > 0 &&
          rect.left < window.innerWidth;
        if (
          inView &&
          (anchor.matches(":hover, :focus-visible") ||
            popup.current?.matches(":hover, :focus-within"))
        )
          return;
      }
      window.clearTimeout(timer.current);
      setPreview(null);
    }
    function outside(event: PointerEvent) {
      if (!popup.current?.contains(event.target as Node)) dismiss();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (popup.current?.contains(document.activeElement)) restore(anchor);
      dismiss();
    }
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [preview]);

  return (
    <>
      <div
        className="min-w-0 space-y-3"
        onPointerOver={(event) => {
          if (event.pointerType === "touch") return;
          const anchor = chartAnchor(event.target);
          if (anchor && anchor !== chartAnchor(event.relatedTarget))
            show(anchor, 230);
        }}
        onPointerOut={(event) => {
          const anchor = chartAnchor(event.target);
          if (
            event.pointerType !== "touch" &&
            anchor &&
            anchor !== chartAnchor(event.relatedTarget)
          )
            leave();
        }}
        onPointerUp={(event) => {
          const anchor = chartAnchor(event.target);
          if (event.pointerType === "touch" && anchor) show(anchor, 0);
        }}
        onFocus={(event) => {
          const anchor = chartAnchor(event.target);
          if (
            anchor &&
            !restoringFocus.current &&
            anchor.matches(":focus-visible")
          )
            show(anchor, 230);
        }}
        onBlur={(event) => {
          if (
            chartAnchor(event.target) &&
            !popup.current?.contains(event.relatedTarget)
          )
            hide();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && preview?.anchor === event.target) {
            event.preventDefault();
            popup.current?.querySelector("button")?.focus();
          }
        }}
      >
        <PreviewContext.Provider
          value={{ mode: chart.mode, cache, quoteForPreview, expand }}
        >
          {children}
        </PreviewContext.Provider>
      </div>
      {preview &&
        createPortal(
          <div
            ref={popup}
            onPointerEnter={cancelTimer}
            onPointerLeave={(event) => {
              if (chartAnchor(event.relatedTarget) !== preview.anchor) leave();
            }}
            onFocus={cancelTimer}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) hide();
            }}
          >
            <TickerPreview
              key={preview.symbol}
              {...preview}
              mode={chart.mode}
              quote={quoteForPreview?.(preview.symbol)}
              cache={cache}
              onExpand={() => expand(preview)}
            />
          </div>,
          document.body,
        )}
      {expanded && (
        <ExpandedChart
          target={expanded}
          chart={chart}
          close={() => {
            setExpanded(null);
            const anchor = expanded.anchor;
            if (anchor) {
              // Wait for the modal to release the page from inertness.
              requestAnimationFrame(() => restore(anchor));
            } else {
              const url = new URL(window.location.href);
              url.searchParams.delete("chart");
              window.history.replaceState(window.history.state, "", url);
            }
          }}
        />
      )}
    </>
  );
}

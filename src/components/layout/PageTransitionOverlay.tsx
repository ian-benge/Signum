"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  beginPageTransition,
  endPageTransition,
  shouldStartPageTransition,
  subscribePageTransition,
} from "@/lib/navigation/page-transition";

const SAFETY_MS = 20_000;

export function PageTransitionOverlay() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const [pending, setPending] = useState(false);

  useEffect(() => subscribePageTransition(setPending), []);

  useEffect(() => {
    endPageTransition();
  }, [pathname, search]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      let next: URL;
      try {
        next = new URL(anchor.href);
      } catch {
        return;
      }
      if (!shouldStartPageTransition(new URL(window.location.href), next)) {
        return;
      }
      beginPageTransition();
    }

    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => endPageTransition(), SAFETY_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);

  if (!pending) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-12 z-40 h-0.5 overflow-hidden bg-[var(--ib-surface-2)] lg:left-[216px] lg:top-[52px]"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">Loading page</span>
      <div className="ib-page-progress h-full w-1/3 bg-[var(--signum-500)]" />
    </div>
  );
}

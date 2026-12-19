"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Member = { ticker: string; name: string | null };

export function BasketTitle({
  name,
  members,
  standalone = false,
}: {
  name: string;
  members?: Member[];
  standalone?: boolean;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [position, setPosition] = useState<React.CSSProperties | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);

  const cancelHide = useCallback(() => {
    window.clearTimeout(timer.current);
  }, []);
  const hide = useCallback(() => {
    cancelHide();
    setPosition(null);
  }, [cancelHide]);
  const leave = useCallback(() => {
    cancelHide();
    timer.current = window.setTimeout(hide, 160);
  }, [cancelHide, hide]);
  const show = useCallback(() => {
    cancelHide();
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;
    setContainer(anchor.current?.closest("dialog") ?? document.body);
    const width = Math.min(330, window.innerWidth - 24);
    const below = window.innerHeight - rect.bottom;
    const above = rect.top > below && below < 300;
    setPosition({
      width,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      maxHeight: Math.min(335, (above ? rect.top : below) - 16),
      ...(above
        ? { bottom: window.innerHeight - rect.top + 5 }
        : { top: rect.bottom + 5 }),
    });
  }, [cancelHide]);

  useEffect(() => {
    const trigger = anchor.current?.closest("button,a") ?? anchor.current;
    trigger?.addEventListener("focus", show);
    trigger?.addEventListener("blur", leave);
    return () => {
      trigger?.removeEventListener("focus", show);
      trigger?.removeEventListener("blur", leave);
      cancelHide();
    };
  }, [members?.length, cancelHide, show, leave]);

  useEffect(() => {
    if (!position) return;
    function onScroll(event: Event) {
      if (!(
        event.target instanceof Node && popup.current?.contains(event.target)
      ))
        hide();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        hide();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        popup.current?.scrollBy(0, event.key === "ArrowDown" ? 64 : -64);
      }
    }
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", hide);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("keydown", onKey);
    };
  }, [position, hide]);

  if (!members?.length) return <>{name}</>;
  return (
    <>
      <span
        ref={anchor}
        tabIndex={standalone ? 0 : undefined}
        className="cursor-help decoration-[var(--ib-text-muted)] underline-offset-2 hover:underline hover:decoration-dotted"
        onMouseEnter={show}
        onMouseLeave={leave}
        onClick={hide}
        aria-describedby={position ? id : undefined}
      >
        {name}
      </span>
      {position &&
        container &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            ref={popup}
            style={position}
            onMouseEnter={cancelHide}
            onMouseLeave={leave}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[150] overflow-y-auto overscroll-contain rounded-md border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] text-left text-xs font-normal text-[var(--ib-text-primary)] shadow-xl"
          >
            <div className="sticky top-0 flex justify-between gap-2 border-b border-[var(--ib-border-subtle)] bg-[var(--ib-surface-2)] px-3 py-2 font-semibold">
              <span>{name}</span>
              <span className="font-mono">{members.length}</span>
            </div>
            <ul className="divide-y divide-[var(--ib-border-subtle)] px-3">
              {members.map((member) => (
                <li
                  key={member.ticker}
                  className="grid grid-cols-[4.5rem_1fr] py-1.5"
                >
                  <span className="font-mono font-medium">{member.ticker}</span>
                  <span className="text-[var(--ib-text-secondary)]">
                    {member.name !== member.ticker ? member.name : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>,
          container,
        )}
    </>
  );
}

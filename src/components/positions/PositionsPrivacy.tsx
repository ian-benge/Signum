"use client";

import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import {
  BOOK_PNL_WINDOW_LABELS,
  BOOK_PNL_WINDOWS,
  type BookPnlWindow,
} from "@/lib/positions/value-privacy";
import { usePositionsPrivacy } from "@/components/positions/privacy-context";

export function PositionsValuePrivacyToggle() {
  const { hideValues, toggleHideValues } = usePositionsPrivacy();
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      className="max-sm:size-11 max-sm:px-0"
      aria-pressed={hideValues}
      aria-label={hideValues ? "Show values" : "Hide values"}
      onClick={toggleHideValues}
    >
      {hideValues ? (
        <Eye aria-hidden="true" className="size-3.5" />
      ) : (
        <EyeOff aria-hidden="true" className="size-3.5" />
      )}
      <span className="hidden sm:inline">{hideValues ? "Show values" : "Hide values"}</span>
    </Button>
  );
}

export function BookPnlWindowToggle({
  className,
  value,
  onChange,
  windows = BOOK_PNL_WINDOWS,
  "aria-label": ariaLabel = "P&L timeframe",
}: {
  className?: string;
  value?: BookPnlWindow;
  onChange?: (window: BookPnlWindow) => void;
  windows?: readonly BookPnlWindow[];
  "aria-label"?: string;
}) {
  const privacy = usePositionsPrivacy();
  const pnlWindow = value ?? privacy.pnlWindow;
  const setPnlWindow = onChange ?? privacy.setPnlWindow;
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn("flex flex-wrap items-center gap-0.5 rounded-md bg-[var(--ib-surface-inset)] p-0.5", className)}
    >
      {windows.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={pnlWindow === item}
          onClick={() => setPnlWindow(item)}
          className={cn(
            "min-h-7 rounded-[4px] px-2 font-mono text-[11px] font-medium max-sm:min-h-10 max-sm:min-w-10",
            pnlWindow === item
              ? "bg-[var(--ib-surface-selected)] text-[var(--ib-maroon-300)]"
              : "text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]",
          )}
        >
          {BOOK_PNL_WINDOW_LABELS[item]}
        </button>
      ))}
    </div>
  );
}

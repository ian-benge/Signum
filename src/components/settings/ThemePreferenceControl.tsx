"use client";

import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { Panel } from "@/components/ui/Panel";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils/cn";

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  icon: typeof Moon;
}> = [
  {
    value: "dark",
    label: "Dark",
    icon: Moon,
  },
  {
    value: "light",
    label: "Light",
    icon: Sun,
  },
  {
    value: "system",
    label: "System",
    icon: Monitor,
  },
];

export function ThemePreferenceControl() {
  const { preference, resolved, setPreference } = useTheme();
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function selectAt(index: number) {
    const option = OPTIONS[index];
    if (!option) return;
    setPreference(option.value);
    optionRefs.current[index]?.focus();
  }

  function onRadioKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    if (
      event.key !== "ArrowRight" &&
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp"
    ) {
      return;
    }
    event.preventDefault();
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = (currentIndex + delta + OPTIONS.length) % OPTIONS.length;
    selectAt(nextIndex);
  }

  return (
    <Panel
      title="Appearance"
      description="Theme preference is stored in this browser."
      bodyClassName="space-y-2 p-3"
    >
      <div
        role="radiogroup"
        aria-label="Theme preference"
        className="grid grid-cols-3 gap-2"
      >
        {OPTIONS.map((option, index) => {
          const Icon = option.icon;
          const selected = preference === option.value;
          return (
            <button
              key={option.value}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-label={option.label}
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectAt(index)}
              onKeyDown={(event) => onRadioKeyDown(event, index)}
              className={cn(
                "relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-[var(--radius-sm)] border px-2 py-2 text-[13px] font-medium transition-colors",
                selected
                  ? "border-[var(--ib-maroon-300)] bg-[var(--ib-surface-selected)] text-[var(--ib-maroon-300)]"
                  : "border-[var(--ib-border-strong)] bg-[var(--ib-surface-inset)] text-[var(--ib-text-secondary)] hover:border-[var(--ib-border-control)] hover:bg-[var(--ib-surface-hover)]",
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              {option.label}
              {selected ? (
                <Check
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 size-3.5"
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <p aria-live="polite" className="text-xs text-[var(--ib-text-secondary)]">
        Active · {resolved}
        {preference === "system" ? " (from system)" : ""}
      </p>
    </Panel>
  );
}

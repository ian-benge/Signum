import { FlaskConical } from "lucide-react";

export function DemoBanner() {
  return (
    <div
      role="status"
      title="Fixture data · no live provider calls"
      className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[color-mix(in_oklab,var(--state-mock)_25%,transparent)] bg-[color-mix(in_oklab,var(--state-mock)_7%,transparent)] px-2 py-1 text-[11px] font-medium text-[var(--state-mock)]"
    >
      <FlaskConical aria-hidden className="size-3" />
      <span>Mock workspace</span>
      <span className="sr-only">Fixture data · no live provider calls</span>
    </div>
  );
}

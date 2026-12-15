import { cn } from "@/lib/utils/cn";

export function PageHeader({
  title,
  description,
  actions,
  className,
  eyebrow,
  compact = false,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
  eyebrow?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2",
        compact ? "mb-0" : "mb-4",
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow ? (
          <p className="sr-only">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-xl leading-7 font-semibold tracking-[-0.03em] text-[var(--ib-text-primary)] sm:text-[22px]">
          {title}
        </h1>
        {description ? (
          <p
            className={cn(
              "mt-0.5 max-w-3xl text-[var(--ib-text-muted)]",
              compact ? "text-[12px] leading-4" : "text-[13px] leading-5",
            )}
          >
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

import Form from "next/form";
import Link from "next/link";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/Button";

export type ArchiveFilterValues = {
  q?: string;
  edition?: string;
  from?: string;
  to?: string;
};

const fieldClassName =
  "mt-1 block h-11 w-full min-w-0 rounded-[var(--radius-sm)] border border-[var(--ib-border-control)] bg-[var(--ib-surface-inset)] px-2 text-sm font-normal text-[var(--ib-text-primary)] focus:border-[var(--ib-focus)] sm:h-9";

export function ArchiveFilters({
  values,
  hasFilters,
}: {
  values: ArchiveFilterValues;
  hasFilters: boolean;
}) {
  return (
    <Form
      action="/archive"
      role="search"
      aria-label="Search the archive"
      key={JSON.stringify(values)}
      className="grid min-w-0 grid-cols-2 items-end gap-2 rounded-[var(--radius-md)] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] p-3 text-xs font-medium text-[var(--ib-text-secondary)] sm:grid-cols-3 xl:grid-cols-[minmax(0,1fr)_11rem_10rem_10rem_auto]"
    >
      <label className="col-span-2 min-w-0 xl:col-span-1">
        Search research
        <span className="relative block">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-[var(--ib-text-muted)]"
          />
          <input
            type="search"
            name="q"
            defaultValue={values.q ?? ""}
            placeholder="Headline, ticker or report ID"
            autoComplete="off"
            className={`${fieldClassName} pl-8`}
          />
        </span>
      </label>
      <label className="col-span-full min-w-0 sm:col-span-1">
        Edition
        <select
          name="edition"
          defaultValue={values.edition ?? ""}
          className={fieldClassName}
        >
          <option value="">All editions</option>
          <option value="premarket">Premarket</option>
          <option value="midday">Midday</option>
          <option value="close_postmarket">Close / Postmarket</option>
        </select>
      </label>
      <label className="min-w-0">
        From
        <input
          type="date"
          name="from"
          defaultValue={values.from ?? ""}
          className={fieldClassName}
        />
      </label>
      <label className="min-w-0">
        To
        <input
          type="date"
          name="to"
          defaultValue={values.to ?? ""}
          className={fieldClassName}
        />
      </label>
      <div className="col-span-full flex items-center justify-end gap-2 sm:col-span-1">
        {hasFilters ? (
          <Link
            href="/archive"
            className="inline-flex h-11 items-center justify-center rounded-[var(--radius-sm)] px-3 text-sm hover:bg-[var(--ib-surface-2)] sm:h-9"
          >
            Reset
          </Link>
        ) : null}
        <Button type="submit" variant="primary" className="max-sm:flex-1">
          Apply filters
        </Button>
      </div>
    </Form>
  );
}

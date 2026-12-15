"use client";

import Link from "next/link";
import { cn } from "@/lib/utils/cn";

export const ADMIN_SECTION_GROUPS = [
  {
    label: "Access",
    sections: [
      {
        key: "team",
        label: "Team access",
        description: "Members and invitations",
      },
    ],
  },
  {
    label: "Configuration",
    sections: [
      {
        key: "schedule",
        label: "Report schedule",
        description: "Edition timing and grace window",
      },
      {
        key: "sources",
        label: "Source registry",
        description: "Configured source capability",
      },
      {
        key: "market-data",
        label: "Market data",
        description: "Feed, licensing, and quota",
      },
      {
        key: "ai-routing",
        label: "AI routing",
        description: "Provider order and prompt version",
      },
    ],
  },
  {
    label: "Operations",
    sections: [
      {
        key: "jobs",
        label: "Report jobs",
        description: "Stages and latest updates",
      },
      {
        key: "deliveries",
        label: "Deliveries",
        description: "Attempts, recipients, and retries",
      },
      {
        key: "audit",
        label: "Audit history",
        description: "Administrative activity",
      },
      {
        key: "instruments",
        label: "Instrument queue",
        description: "Unresolved ticker identity",
      },
    ],
  },
] as const;

export type AdminSectionKey =
  (typeof ADMIN_SECTION_GROUPS)[number]["sections"][number]["key"];

const ADMIN_SECTION_KEYS = ADMIN_SECTION_GROUPS.flatMap((group) =>
  group.sections.map((section) => section.key),
) as readonly AdminSectionKey[];

export const LIVE_ADMIN_SECTIONS: readonly AdminSectionKey[] = ["instruments"];

export function normalizeAdminSection(
  raw: string | null,
  allowed: readonly AdminSectionKey[] = ADMIN_SECTION_KEYS,
): AdminSectionKey {
  if (allowed.includes(raw as AdminSectionKey)) return raw as AdminSectionKey;
  return allowed[0] ?? "team";
}

export function AdminSectionNav({
  active,
  onMobileChange,
  allowed = ADMIN_SECTION_KEYS,
}: {
  active: AdminSectionKey;
  onMobileChange: (section: AdminSectionKey) => void;
  allowed?: readonly AdminSectionKey[];
}) {
  const groups = ADMIN_SECTION_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => allowed.includes(section.key)),
  })).filter((group) => group.sections.length > 0);
  return (
    <aside className="min-w-0 lg:sticky lg:top-16 lg:self-start">
      <div className="flex items-center gap-3 lg:hidden">
        <label
          htmlFor="admin-section"
          className="text-xs font-medium text-[var(--ib-text-secondary)]"
        >
          <span className="sr-only">Data Operations</span> Section
        </label>
        <select
          id="admin-section"
          value={active}
          onChange={(event) =>
            onMobileChange(event.target.value as AdminSectionKey)
          }
          className="h-11 min-w-0 flex-1 rounded-[4px] border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] px-3 text-sm text-[var(--ib-text-primary)] sm:h-9"
        >
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.sections.map((section) => (
                <option key={section.key} value={section.key}>
                  {section.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      <nav
        aria-label="Admin sections"
        className="hidden max-h-[calc(100svh-7rem)] overflow-y-auto rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] p-2 lg:block"
      >
        {groups.map((group, groupIndex) => (
          <div
            key={group.label}
            className={cn(
              groupIndex > 0 &&
                "mt-2 border-t border-[var(--ib-border-subtle)] pt-2",
            )}
          >
            <p className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.sections.map((section) => {
                const selected = section.key === active;

                return (
                  <li key={section.key}>
                    <Link
                      href={`/admin?tab=${section.key}`}
                      aria-current={selected ? "page" : undefined}
                      title={section.description}
                      className={cn(
                        "relative block rounded-[4px] border-l-2 px-2.5 py-2 transition-colors",
                        selected
                          ? "border-l-[var(--ib-maroon-300)] bg-[var(--ib-surface-selected)] text-[var(--ib-text-primary)]"
                          : "border-l-transparent text-[var(--ib-text-secondary)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]",
                      )}
                    >
                      <span className="block text-[13px] font-medium">
                        {section.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

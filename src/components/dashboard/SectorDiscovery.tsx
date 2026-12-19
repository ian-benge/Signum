"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, LoaderCircle, Search, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BasketTitle } from "./BasketTitle";
import type {
  HeatmapDiscoveryModels,
  Proposal,
  ThemeReview,
} from "@/lib/dashboard/sector-discovery";
import { toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";
import { formatCompactCurrency } from "@/lib/utils/format";

type Group = {
  id: string;
  name: string;
  members?: { ticker: string; name: string | null }[];
};
type Plan = { groups: Group[]; batchSize: number };
type Batch = { proposals: Proposal[]; skipped: number };

async function post<T>(body: object, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/dashboard/sectors/discover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch(() => {
    throw new Error("The connection was interrupted. Please retry.");
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : "The heatmap service is unavailable. Please retry.",
    );
  return data;
}

type Busy = "search" | "save" | null;
type DiscoveryTab = keyof HeatmapDiscoveryModels;
const modelNames: Record<string, string> = {
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.3-astra": "GPT-6.3 Astra",
};

function CompanyChoice({
  item,
  group,
  busy,
  selected,
  setSelected,
}: {
  item: Proposal;
  group: { name: string };
  busy: Busy;
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
}) {
  return (
    <div className="flex gap-2">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
        disabled={busy === "save"}
        checked={selected.has(item.token)}
        aria-label={"Add " + item.ticker + " to " + group.name}
        onChange={(event) => {
          const next = new Set(selected);
          if (event.target.checked) next.add(item.token);
          else next.delete(item.token);
          setSelected(next);
        }}
      />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <strong className="font-mono">{item.ticker}</strong>
          <span className="break-words text-[var(--ib-text-secondary)]">
            {item.name}
          </span>
          <span className="ml-auto font-mono text-[11px]">
            {formatCompactCurrency(item.marketCap)} cap
          </span>
        </div>
        <p className="leading-4 text-[var(--ib-text-secondary)]">
          {item.reason}
        </p>
        <a
          href={item.source}
          className="inline-flex items-center gap-1 break-all text-[11px] underline underline-offset-2"
          target="_blank"
          rel="noreferrer"
        >
          {new URL(item.source).hostname}
          <ArrowUpRight size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

export function SectorDiscovery({
  onSaved,
  groups = [],
  models,
}: {
  onSaved: () => void;
  groups?: Group[];
  models: HeatmapDiscoveryModels;
}) {
  const [tab, setTab] = useState<DiscoveryTab>("Companies");
  const [topic, setTopic] = useState("");
  const [ideas, setIdeas] = useState<ThemeReview[] | null>(null);
  const [created, setCreated] = useState(new Set<string>());
  const [themeSelection, setThemeSelection] = useState(new Set<string>());
  const [themeError, setThemeError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [checked, setChecked] = useState(0);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState<Busy>(null);
  const [workingTab, setWorkingTab] = useState<DiscoveryTab>("Companies");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<number | null>(null);
  const memberships = new Map(
    groups.map((group) => [
      group.id,
      new Set(group.members?.map((member) => toCanonicalSymbol(member.ticker))),
    ]),
  );
  const pendingProposals = proposals.filter(
    (item) =>
      !memberships.get(item.sectorId)?.has(toCanonicalSymbol(item.ticker)),
  );
  const searchRunning = busy === "search" && workingTab === tab;

  useEffect(() => () => active.current?.abort(), []);

  async function search(resume = false) {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    const { signal } = controller;
    setWorkingTab("Companies");
    setBusy("search");
    setError("");
    if (!resume) {
      setPlan(null);
      setChecked(0);
      setProposals([]);
      setSelected(new Set());
      setSaved(null);
      setSkipped(0);
    }
    try {
      const next =
        (resume && plan) || (await post<Plan>({ action: "plan" }, signal));
      if (signal.aborted) return;
      setPlan(next);
      for (
        let start = resume ? checked : 0;
        start < next.groups.length;
        start += next.batchSize
      ) {
        const ids = next.groups
          .slice(start, start + next.batchSize)
          .map((group) => group.id);
        const batch = await post<Batch>({ action: "scan", ids }, signal);
        if (signal.aborted) return;
        setProposals((prev) => [...prev, ...batch.proposals]);
        setSkipped((prev) => prev + batch.skipped);
        setChecked(start + ids.length);
      }
    } catch (cause) {
      if (!signal.aborted)
        setError(cause instanceof Error ? cause.message : "Search failed.");
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  const chosen = pendingProposals.filter((item) => selected.has(item.token));
  async function save() {
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setWorkingTab("Companies");
    setBusy("save");
    try {
      const { added } = await post<{ added: number }>(
        { action: "apply", proposals: chosen },
        controller.signal,
      );
      const applied = new Set(chosen.map((item) => item.token));
      setProposals((prev) => prev.filter((item) => !applied.has(item.token)));
      setSelected(new Set());
      setSaved(added);
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save coverage.",
      );
    } finally {
      setBusy(null);
    }
  }

  function pause() {
    active.current?.abort();
    setBusy(null);
  }

  async function findThemes() {
    const controller = new AbortController();
    active.current = controller;
    setWorkingTab("Themes");
    setBusy("search");
    setThemeError("");
    setIdeas(null);
    try {
      const result = await post<{ themes: ThemeReview[] }>(
        { action: "themes", topic: topic.trim() },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setIdeas(result.themes);
      setCreated(new Set());
      setThemeSelection(
        new Set(
          result.themes.flatMap((idea) =>
            idea.companies.map((company) => company.token),
          ),
        ),
      );
    } catch (cause) {
      if (!controller.signal.aborted)
        setThemeError(
          cause instanceof Error ? cause.message : "Theme search failed.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  async function createTheme(theme: ThemeReview) {
    const controller = new AbortController();
    active.current = controller;
    setWorkingTab("Themes");
    setBusy("save");
    setThemeError("");
    try {
      await post({ action: "createTheme", theme }, controller.signal);
      setCreated((prev) => new Set([...prev, theme.name]));
      onSaved();
    } catch (cause) {
      setThemeError(
        cause instanceof Error ? cause.message : "Unable to create this theme.",
      );
    } finally {
      setBusy(null);
    }
  }

  const total = plan?.groups.length ?? 0;
  const incomplete = !plan || checked < total;
  const current = plan?.groups
    .slice(checked, checked + plan.batchSize)
    .map((g) => g.name)
    .join(" · ");
  return (
    <>
      <Button
        size="sm"
        aria-haspopup="dialog"
        title="Open company discovery"
        onClick={() => {
          setTab("Companies");
          dialog.current?.showModal();
        }}
      >
        <Search size={14} aria-hidden="true" />
        Find new companies
      </Button>
      <Button
        size="sm"
        aria-haspopup="dialog"
        onClick={() => {
          setTab("Themes");
          dialog.current?.showModal();
        }}
      >
        New themes
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="discovery-title"
        onCancel={(event) => {
          if (busy === "save") event.preventDefault();
        }}
        className="m-auto w-[min(38rem,94vw)] rounded-lg border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] p-0 text-[var(--ib-text-primary)] shadow-2xl backdrop:bg-black/65"
      >
        <div className="flex max-h-[85dvh] flex-col text-xs">
          <div className="space-y-2 border-b border-[var(--ib-border-subtle)] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <h3 id="discovery-title" className="text-sm font-semibold">
                Heatmap discovery
              </h3>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Close search"
                disabled={busy === "save"}
                onClick={() => dialog.current?.close()}
              >
                <X size={16} />
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1" role="tablist" aria-label="Discovery">
                {(["Companies", "Themes"] as const).map((value) => (
                  <Button
                    key={value}
                    role="tab"
                    aria-selected={tab === value}
                    size="sm"
                    variant={tab === value ? "secondary" : "ghost"}
                    disabled={busy === "save"}
                    onClick={() => setTab(value)}
                  >
                    {value}
                  </Button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-[var(--ib-text-muted)]">
                {modelNames[models[tab]] ?? models[tab]}
              </span>
            </div>
            <p className="text-[var(--ib-text-muted)]">
              Searches continue when you close this window. Reopen it to review
              your results and selections.
            </p>
            {busy === "search" && workingTab !== tab && (
              <p role="status" className="text-[var(--ib-text-muted)]">
                {workingTab} search is still running.
              </p>
            )}
          </div>
          {tab === "Companies" ? (
            <div
              role="tabpanel"
              aria-label="Companies"
              className="flex min-h-0 flex-col"
            >
              <div className="space-y-2 border-b border-[var(--ib-border-subtle)] px-4 py-3">
                <p className="text-[var(--ib-text-muted)]">
                  OpenAI searches the web for companies gaining traction in each
                  sector and theme. Review the sources before adding companies
                  to shared coverage. Existing members stay in place.
                </p>
                <div role="status" className="space-y-2">
                  {saved !== null && (
                    <p className="flex items-center gap-1.5 font-medium">
                      <Check size={14} aria-hidden="true" />
                      {saved
                        ? "Added " +
                          saved +
                          " " +
                          (saved === 1 ? "membership" : "memberships") +
                          " to the heatmap."
                        : "All selected companies were already included."}
                    </p>
                  )}
                  {(plan || searchRunning || error) && (
                    <>
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        {searchRunning && (
                          <LoaderCircle
                            size={14}
                            className="animate-spin"
                            aria-hidden="true"
                          />
                        )}
                        {plan
                          ? checked + " of " + total + " groups checked"
                          : searchRunning
                            ? "Loading sectors and themes…"
                            : "Search unavailable"}
                        {pendingProposals.length > 0 && (
                          <span className="ml-auto font-mono">
                            {pendingProposals.length} suggested
                          </span>
                        )}
                      </div>
                      {searchRunning && plan && (
                        <>
                          <progress
                            aria-label="Groups checked"
                            className="block h-1 w-full accent-[var(--accent)]"
                            max={total || 1}
                            value={checked}
                          />
                          <p className="text-[var(--ib-text-muted)]">
                            {current}
                          </p>
                        </>
                      )}
                      {skipped > 0 && (
                        <p className="text-[var(--ib-text-muted)]">
                          Skipped {skipped} duplicate, ineligible or unverified
                          suggestions.
                        </p>
                      )}
                      {!busy &&
                        !incomplete &&
                        !pendingProposals.length &&
                        saved === null && (
                          <p>
                            {total
                              ? "No verified additions found."
                              : "No active sectors or themes to check."}
                          </p>
                        )}
                    </>
                  )}
                </div>
                {error && (
                  <p role="alert" className="text-[var(--state-warning)]">
                    {error}
                  </p>
                )}
              </div>
              {pendingProposals.length > 0 && (
                <div className="min-h-0 overflow-y-auto px-4">
                  {plan?.groups.map((group) => {
                    const items = pendingProposals.filter(
                      (item) => item.sectorId === group.id,
                    );
                    if (!items.length) return null;
                    return (
                      <section
                        key={group.id}
                        className="border-b border-[var(--ib-border-subtle)] py-3 last:border-none"
                      >
                        <h4 className="mb-2 font-semibold">
                          <BasketTitle
                            name={group.name}
                            members={
                              groups.find((item) => item.id === group.id)
                                ?.members
                            }
                            standalone
                          />
                        </h4>
                        <div className="space-y-3">
                          {items.map((item) => (
                            <CompanyChoice
                              key={item.token}
                              item={item}
                              group={group}
                              busy={busy}
                              selected={selected}
                              setSelected={setSelected}
                            />
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--ib-border-subtle)] px-4 py-3">
                {searchRunning ? (
                  <Button size="sm" onClick={pause}>
                    Pause search
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      disabled={busy === "save"}
                      onClick={() => dialog.current?.close()}
                    >
                      Close
                    </Button>
                    {incomplete && (plan || error) && (
                      <Button
                        size="sm"
                        disabled={!!busy}
                        onClick={() => void search(true)}
                      >
                        {error ? "Retry search" : "Resume search"}
                      </Button>
                    )}
                    {(plan || !error) && (
                      <Button
                        size="sm"
                        disabled={!!busy}
                        onClick={() => void search()}
                      >
                        {plan ? "Search again" : "Search companies"}
                      </Button>
                    )}
                    {pendingProposals.length > 0 && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!chosen.length || !!busy}
                        onClick={() => void save()}
                      >
                        {busy === "save"
                          ? "Saving…"
                          : "Add selected (" + chosen.length + ")"}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          ) : (
            <div
              role="tabpanel"
              aria-label="Themes"
              className="flex min-h-0 flex-col"
            >
              <form
                className="space-y-2 border-b border-[var(--ib-border-subtle)] px-4 py-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) void findThemes();
                }}
              >
                <label className="block font-medium" htmlFor="theme-topic">
                  Theme or company{" "}
                  <span className="font-normal text-[var(--ib-text-muted)]">
                    (optional)
                  </span>
                </label>
                <input
                  id="theme-topic"
                  aria-describedby="theme-disclosure"
                  className="h-9 w-full rounded border border-[var(--ib-border-control)] bg-[var(--ib-surface-2)] px-2 text-sm"
                  placeholder="e.g. Superintelligence, Anthropic"
                  maxLength={160}
                  value={topic}
                  disabled={!!busy}
                  onChange={(event) => setTopic(event.target.value)}
                />
                <p
                  id="theme-disclosure"
                  className="text-xs text-[var(--ib-text-muted)]"
                >
                  OpenAI web search receives this topic. Enter a public company
                  or theme and leave out private details.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    disabled={!!busy}
                  >
                    <Search size={14} />
                    {topic.trim() ? "Research theme" : "Find emerging themes"}
                  </Button>
                  {searchRunning && (
                    <Button size="sm" onClick={pause}>
                      Stop search
                    </Button>
                  )}
                </div>
                {searchRunning ? (
                  <p role="status" className="flex items-center gap-2">
                    <LoaderCircle size={14} className="animate-spin" />
                    Researching catalysts and verifying listed companies…
                  </p>
                ) : (
                  <p className="text-[var(--ib-text-muted)]">
                    Leave blank for up to three emerging themes. Review the
                    sources and keep at least two stocks for each shared basket.
                  </p>
                )}
                {themeError && (
                  <p role="alert" className="text-[var(--state-warning)]">
                    {themeError}
                  </p>
                )}
              </form>
              <div className="min-h-0 divide-y divide-[var(--ib-border-subtle)] overflow-y-auto px-4">
                {ideas?.length === 0 && (
                  <p role="status" className="py-4">
                    No new theme had two verified stocks and supporting sources.
                    Try a broader topic.
                  </p>
                )}
                {ideas?.map((idea) => {
                  const companies = idea.companies.filter((company) =>
                    themeSelection.has(company.token),
                  );
                  return (
                    <section key={idea.name} className="space-y-3 py-4">
                      <h4 className="text-sm font-semibold">{idea.name}</h4>
                      {created.has(idea.name) ? (
                        <p role="status" className="flex items-center gap-1.5">
                          <Check size={14} aria-hidden="true" /> Added to the
                          shared heatmap.
                        </p>
                      ) : (
                        <>
                          <p className="leading-5 text-[var(--ib-text-secondary)]">
                            {idea.thesis}{" "}
                            <a
                              className="inline-flex items-center gap-1 underline underline-offset-2"
                              href={idea.source}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {new URL(idea.source).hostname}
                              <ArrowUpRight size={12} />
                            </a>
                          </p>
                          {idea.companies.map((item) => (
                            <CompanyChoice
                              key={item.token}
                              item={item}
                              group={idea}
                              busy={busy}
                              selected={themeSelection}
                              setSelected={setThemeSelection}
                            />
                          ))}
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[var(--ib-text-muted)]">
                              {companies.length} of {idea.companies.length}{" "}
                              selected
                            </span>
                            <Button
                              size="sm"
                              disabled={!!busy || companies.length < 2}
                              aria-label={"Create theme " + idea.name}
                              onClick={() =>
                                void createTheme({ ...idea, companies })
                              }
                            >
                              Create theme
                            </Button>
                          </div>
                        </>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

"use client";

import { memo, useRef, useState, type FormEvent } from "react";
import { Badge, type BadgeProps } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import type { FixtureProposal } from "@/lib/fixtures/proposals";

type ProposalType = FixtureProposal["type"];
type SessionState = "submitting" | "accepted";

type ProposalRow = FixtureProposal & {
  demo?: boolean;
  sessionState?: SessionState;
};

type Feedback = { tone: "error" | "success"; message: string } | null;

type FieldErrors = Partial<Record<"title" | "detail", string>>;

type CreateProposalResponse = {
  id?: unknown;
  type?: unknown;
  title?: unknown;
  detail?: unknown;
  status?: unknown;
  submittedBy?: unknown;
  submittedAt?: unknown;
  reviewedBy?: unknown;
  reviewedAt?: unknown;
  demo?: unknown;
  error?: unknown;
};

const PROPOSAL_TYPES: Array<{
  value: ProposalType;
  label: string;
  description: string;
}> = [
  {
    value: "watchlist_add",
    label: "Add to watchlist",
    description: "Request an additional ticker in shared coverage.",
  },
  {
    value: "watchlist_remove",
    label: "Remove from watchlist",
    description: "Request removal of an existing shared ticker.",
  },
  {
    value: "sector_change",
    label: "Change sector coverage",
    description: "Request a sector membership or taxonomy adjustment.",
  },
  {
    value: "threshold_change",
    label: "Change mover threshold",
    description: "Request an adjustment to a configured materiality threshold.",
  },
];

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
  timeZoneName: "short",
});

function proposalTypeLabel(type: ProposalType): string {
  return PROPOSAL_TYPES.find((option) => option.value === type)?.label ?? type;
}

function statusTone(status: FixtureProposal["status"]): BadgeProps["tone"] {
  if (status === "approved") return "positive";
  if (status === "rejected") return "error";
  if (status === "pending") return "info";
  return "neutral";
}

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Time unavailable"
    : dateTimeFormatter.format(parsed);
}

const ReviewQueue = memo(function ReviewQueue({
  rows,
}: {
  rows: ProposalRow[];
}) {
  const pendingCount = rows.filter((row) => row.status === "pending").length;
  const reviewedCount = rows.filter(
    (row) => row.reviewedBy || row.reviewedAt,
  ).length;
  return (
    <Panel
      title="Review queue"
      actions={
        <div className="flex items-center gap-1.5">
          <Badge tone="info">{pendingCount} pending</Badge>
          <Badge tone="neutral">{reviewedCount} reviewed</Badge>
        </div>
      }
      bodyClassName="p-0"
    >
      {!rows.length ? (
        <p className="p-3 text-sm text-[var(--ib-text-secondary)]">
          No proposals yet.
        </p>
      ) : null}
      <ul
        aria-label="Proposal review queue"
        className="@container divide-y divide-[var(--ib-border-subtle)]"
      >
        {rows.map((row) => (
          <li
            key={row.id}
            className="min-w-0 space-y-2 p-3 [overflow-wrap:anywhere]"
          >
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold leading-5 text-[var(--ib-text-primary)]">
                  {row.title}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--ib-maroon-300)]">
                  {proposalTypeLabel(row.type)}
                </p>
              </div>
              <Badge tone={statusTone(row.status)}>{row.status}</Badge>
            </div>
            {row.detail.length > 180 ? (
              <details className="text-[13px] leading-5 text-[var(--ib-text-secondary)]">
                <summary className="cursor-pointer py-1 font-medium">
                  Read rationale
                </summary>
                <p className="whitespace-pre-wrap">{row.detail}</p>
              </details>
            ) : (
              <p className="whitespace-pre-wrap text-[13px] leading-5 text-[var(--ib-text-secondary)]">
                {row.detail}
              </p>
            )}
            <dl className="grid gap-2 text-xs leading-5 text-[var(--ib-text-secondary)] @sm:grid-cols-2">
              <div>
                <dt className="inline text-[var(--ib-text-muted)]">
                  Submitted by{" "}
                </dt>
                <dd className="inline">
                  {row.submittedBy}
                  <time
                    dateTime={row.submittedAt}
                    className="block text-[var(--ib-text-muted)]"
                  >
                    {formatDateTime(row.submittedAt)}
                  </time>
                </dd>
              </div>
              {row.reviewedBy || row.reviewedAt ? (
                <div>
                  <dt className="inline text-[var(--ib-text-muted)]">
                    Reviewed{row.reviewedBy ? " by " : ""}
                  </dt>
                  <dd className="inline">
                    {row.reviewedBy}
                    {row.reviewedAt ? (
                      <time
                        dateTime={row.reviewedAt}
                        className="block text-[var(--ib-text-muted)]"
                      >
                        {formatDateTime(row.reviewedAt)}
                      </time>
                    ) : null}
                  </dd>
                </div>
              ) : null}
            </dl>
            {row.sessionState ? (
              <div>
                <Badge
                  tone={row.sessionState === "submitting" ? "warn" : "mock"}
                >
                  {row.sessionState === "submitting"
                    ? "Submitting"
                    : "Session only"}
                </Badge>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
});

export function ProposalsWorkspace({
  initialProposals,
}: {
  initialProposals: FixtureProposal[];
}) {
  const [rows, setRows] = useState<ProposalRow[]>(initialProposals);
  const [type, setType] = useState<ProposalType>("watchlist_add");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [submitting, setSubmitting] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLTextAreaElement>(null);

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!title.trim()) errors.title = "Enter a concise proposal title.";
    if (!detail.trim()) {
      errors.detail = "Explain the requested change and why it is needed.";
    }
    return errors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setFeedback(null);
    const errors = validate();
    setFieldErrors(errors);
    if (errors.title || errors.detail) {
      (errors.title ? titleRef : detailRef).current?.focus();
      return;
    }

    const temporaryId = `session-proposal-${Date.now()}`;
    const submittedAt = new Date().toISOString();
    const optimistic: ProposalRow = {
      id: temporaryId,
      type,
      title: title.trim(),
      detail: detail.trim(),
      status: "pending",
      submittedBy: "Current member · session",
      submittedAt,
      reviewedBy: null,
      reviewedAt: null,
      sessionState: "submitting",
    };

    setSubmitting(true);
    setRows((current) => [optimistic, ...current]);

    try {
      const response = await fetch("/api/proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type,
          title: optimistic.title,
          detail: optimistic.detail,
        }),
      });
      const payload = (await response
        .json()
        .catch(() => ({}))) as CreateProposalResponse;

      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string"
            ? payload.error
            : "The proposal could not be submitted.",
        );
      }
      if (typeof payload.id !== "string") {
        throw new Error("The proposal response was incomplete.");
      }

      const saved: ProposalRow = {
        ...optimistic,
        id: payload.id,
        type: PROPOSAL_TYPES.some((option) => option.value === payload.type)
          ? (payload.type as ProposalType)
          : type,
        title:
          typeof payload.title === "string" ? payload.title : optimistic.title,
        detail:
          typeof payload.detail === "string"
            ? payload.detail
            : optimistic.detail,
        status:
          payload.status === "approved" ||
          payload.status === "rejected" ||
          payload.status === "withdrawn" ||
          payload.status === "pending"
            ? payload.status
            : "pending",
        submittedBy:
          typeof payload.submittedBy === "string"
            ? payload.submittedBy
            : optimistic.submittedBy,
        submittedAt:
          typeof payload.submittedAt === "string"
            ? payload.submittedAt
            : submittedAt,
        reviewedBy:
          typeof payload.reviewedBy === "string" ? payload.reviewedBy : null,
        reviewedAt:
          typeof payload.reviewedAt === "string" ? payload.reviewedAt : null,
        demo: payload.demo === true,
        sessionState: payload.demo === true ? "accepted" : undefined,
      };

      setRows((current) =>
        current.map((row) => (row.id === temporaryId ? saved : row)),
      );
      setType("watchlist_add");
      setTitle("");
      setDetail("");
      setFieldErrors({});
      setFeedback({
        tone: "success",
        message:
          payload.demo === true
            ? "Proposal accepted for admin review. This demo request resets on reload."
            : "Proposal submitted for administrator review.",
      });
    } catch (error) {
      setRows((current) => current.filter((row) => row.id !== temporaryId));
      setFeedback({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "The proposal could not be submitted.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const selectedType = PROPOSAL_TYPES.find((option) => option.value === type)!;

  return (
    <div className="grid min-w-0 items-start gap-3 md:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.5fr)]">
      <Panel title="New proposal">
        <form
          className="space-y-3"
          onSubmit={handleSubmit}
          aria-busy={submitting}
          noValidate
        >
          <div>
            <label
              htmlFor="proposal-type"
              className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
            >
              Request type
            </label>
            <select
              id="proposal-type"
              className="field-control text-sm"
              value={type}
              onChange={(event) => setType(event.target.value as ProposalType)}
              aria-describedby="proposal-type-help"
              disabled={submitting}
            >
              {PROPOSAL_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p
              id="proposal-type-help"
              className="mt-1 text-xs leading-4 text-[var(--ib-text-muted)]"
            >
              {selectedType.description}
            </p>
          </div>

          <div>
            <label
              htmlFor="proposal-title"
              className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
            >
              Proposal title
            </label>
            <input
              id="proposal-title"
              ref={titleRef}
              className="field-control text-sm"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                if (fieldErrors.title)
                  setFieldErrors((current) => ({
                    ...current,
                    title: undefined,
                  }));
              }}
              aria-invalid={Boolean(fieldErrors.title)}
              aria-describedby={
                fieldErrors.title ? "proposal-title-error" : undefined
              }
              maxLength={120}
              disabled={submitting}
              required
            />
            {fieldErrors.title ? (
              <p
                id="proposal-title-error"
                className="mt-1 text-xs text-[var(--market-negative)]"
              >
                {fieldErrors.title}
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="proposal-detail"
              className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
            >
              Rationale and requested change
            </label>
            <textarea
              id="proposal-detail"
              ref={detailRef}
              rows={4}
              className="field-control resize-y text-sm"
              value={detail}
              onChange={(event) => {
                setDetail(event.target.value);
                if (fieldErrors.detail)
                  setFieldErrors((current) => ({
                    ...current,
                    detail: undefined,
                  }));
              }}
              aria-invalid={Boolean(fieldErrors.detail)}
              aria-describedby={
                fieldErrors.detail
                  ? "proposal-detail-help proposal-detail-error"
                  : "proposal-detail-help"
              }
              maxLength={1200}
              disabled={submitting}
              required
            />
            <p
              id="proposal-detail-help"
              className="mt-1 text-xs leading-4 text-[var(--ib-text-muted)]"
            >
              Name the symbol, list or threshold and explain why it should
              change.
            </p>
            {fieldErrors.detail ? (
              <p
                id="proposal-detail-error"
                className="mt-1 text-xs text-[var(--market-negative)]"
              >
                {fieldErrors.detail}
              </p>
            ) : null}
          </div>

          {feedback ? (
            <div
              role={feedback.tone === "error" ? "alert" : "status"}
              className={
                feedback.tone === "error"
                  ? "rounded-[4px] border border-[color-mix(in_oklab,var(--market-negative)_38%,transparent)] bg-[color-mix(in_oklab,var(--market-negative)_8%,transparent)] p-2.5 text-xs leading-5 text-[var(--market-negative)]"
                  : "rounded-[4px] border border-[var(--ib-border-strong)] bg-[var(--ib-surface-2)] p-2.5 text-xs leading-5 text-[var(--ib-text-secondary)]"
              }
            >
              {feedback.message}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ib-border-subtle)] pt-3">
            <p className="text-xs leading-4 text-[var(--ib-text-muted)]">
              Demo · Session only
            </p>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? "Submitting…" : "Submit proposal"}
            </Button>
          </div>
        </form>
      </Panel>

      <ReviewQueue rows={rows} />
    </div>
  );
}

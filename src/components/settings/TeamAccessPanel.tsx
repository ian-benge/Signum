"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import type { TeamMember } from "@/lib/auth/team-types";

type Feedback = { tone: "success" | "error"; message: string };

function randomPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join("");
}

export function TeamAccessPanel({
  initialMembers,
  demo,
  listError = null,
}: {
  initialMembers: TeamMember[];
  demo: boolean;
  listError?: string | null;
}) {
  const [members, setMembers] = useState(initialMembers);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const confirmRef = useRef<HTMLInputElement>(null);
  const [mismatch, setMismatch] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const sorted = useMemo(
    () =>
      [...members].sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
        return a.email.localeCompare(b.email);
      }),
    [members],
  );

  function fillGeneratedPassword() {
    const next = randomPassword();
    setPassword(next);
    setConfirm(next);
    setMismatch(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFeedback(null);
    if (password !== confirm) {
      setMismatch(true);
      confirmRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          displayName: displayName.trim() || undefined,
          role,
          password,
        }),
      });
      const payload = (await response.json()) as {
        member?: TeamMember;
        created?: boolean;
        demo?: boolean;
        error?: string;
      };
      if (!response.ok || !payload.member) {
        throw new Error(payload.error ?? "Unable to add that user.");
      }
      setMembers((current) => {
        const without = current.filter((row) => row.id !== payload.member!.id);
        return [payload.member!, ...without];
      });
      setEmail("");
      setDisplayName("");
      setRole("member");
      setPassword("");
      setConfirm("");
      setShowPassword(false);
      const saved = payload.demo
        ? "Demo session only — this user was not saved to the live desk."
        : payload.created
          ? "User added. They can sign in with the password you set."
          : "That account already existed and is now on this desk. They should use their current password.";
      setFeedback({ tone: "success", message: saved });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Unable to add that user.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 items-start gap-3 md:grid-cols-2">
      <Panel
        title="Add user"
        actions={<Badge tone="brand">Admin only</Badge>}
        bodyClassName="p-3"
      >
        <form
          onSubmit={handleSubmit}
          className="space-y-2.5"
          autoComplete="off"
        >
          <p className="text-xs leading-5 text-[var(--ib-text-secondary)]">
            {demo
              ? "Demo only. No live login will be created."
              : "All active members receive email alerts."}
          </p>
          <div>
            <label
              htmlFor="team-email"
              className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
            >
              Email
            </label>
            <input
              id="team-email"
              type="email"
              required
              autoComplete="off"
              className="field-control text-sm"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={pending}
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
            <div className="min-w-0">
              <label
                htmlFor="team-name"
                className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
              >
                Display name
              </label>
              <input
                id="team-name"
                type="text"
                maxLength={80}
                autoComplete="off"
                className="field-control text-sm"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                disabled={pending}
                placeholder="Optional"
              />
            </div>
            <div>
              <label
                htmlFor="team-role"
                className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
              >
                Role
              </label>
              <select
                id="team-role"
                className="field-control text-sm"
                value={role}
                onChange={(event) =>
                  setRole(event.target.value as "admin" | "member")
                }
                disabled={pending}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
              <label
                htmlFor="team-password"
                className="text-xs font-medium text-[var(--ib-text-secondary)]"
              >
                Password
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="min-h-11 px-1 text-xs text-[var(--ib-maroon-300)] hover:underline sm:min-h-8"
                  aria-controls="team-password team-confirm"
                  onClick={() => setShowPassword((open) => !open)}
                  disabled={pending}
                >
                  {showPassword ? "Hide password" : "Show password"}
                </button>
                <button
                  type="button"
                  className="min-h-11 px-1 text-xs text-[var(--ib-maroon-300)] hover:underline sm:min-h-8"
                  onClick={fillGeneratedPassword}
                  disabled={pending}
                >
                  Generate
                </button>
              </div>
            </div>
            <input
              id="team-password"
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              maxLength={72}
              autoComplete="new-password"
              className="field-control font-mono text-sm"
              aria-describedby="team-password-help"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setMismatch(false);
              }}
              disabled={pending}
            />
          </div>
          <div>
            <label
              htmlFor="team-confirm"
              className="mb-1 block text-xs font-medium text-[var(--ib-text-secondary)]"
            >
              Confirm password
            </label>
            <input
              id="team-confirm"
              ref={confirmRef}
              aria-invalid={mismatch}
              aria-describedby={mismatch ? "team-confirm-error" : undefined}
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              maxLength={72}
              autoComplete="new-password"
              className="field-control font-mono text-sm"
              value={confirm}
              onChange={(event) => {
                setConfirm(event.target.value);
                setMismatch(false);
              }}
              disabled={pending}
            />
            {mismatch ? (
              <p
                id="team-confirm-error"
                role="alert"
                className="mt-1 text-xs text-[var(--market-negative)]"
              >
                Passwords do not match.
              </p>
            ) : null}
          </div>
          <p
            id="team-password-help"
            className="text-xs leading-5 text-[var(--ib-text-muted)]"
          >
            Use 8–72 characters. Share the password separately; it won’t be
            emailed or shown again.
          </p>
          <Button
            type="submit"
            variant="primary"
            disabled={pending}
            aria-busy={pending}
            className="w-full"
          >
            {pending ? "Adding user…" : "Add user"}
          </Button>
          {feedback ? (
            <div
              role={feedback.tone === "error" ? "alert" : "status"}
              className={
                feedback.tone === "error"
                  ? "border border-[color-mix(in_oklab,var(--market-negative)_45%,var(--ib-border-strong))] bg-[color-mix(in_oklab,var(--market-negative)_8%,transparent)] px-3 py-2.5 text-xs leading-5 text-[var(--market-negative)]"
                  : "border border-[var(--ib-border-strong)] bg-[var(--ib-surface-2)] px-3 py-2.5 text-xs leading-5 text-[var(--ib-text-primary)]"
              }
            >
              {feedback.message}
            </div>
          ) : null}
        </form>
      </Panel>

      <Panel
        title="Desk members"
        actions={
          listError ? undefined : (
            <span className="text-xs text-[var(--ib-text-secondary)]">
              {sorted.filter((member) => member.isActive).length} active
            </span>
          )
        }
        bodyClassName={listError || sorted.length === 0 ? "p-3" : "p-0"}
      >
        {listError ? (
          <div
            role="alert"
            className="border border-[color-mix(in_oklab,var(--market-negative)_45%,var(--ib-border-strong))] bg-[color-mix(in_oklab,var(--market-negative)_8%,transparent)] px-3 py-2.5 text-xs leading-5 text-[var(--market-negative)]"
          >
            {listError}
          </div>
        ) : sorted.length === 0 ? (
          <p className="text-[13px] text-[var(--ib-text-muted)]">
            No members on this desk yet.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--ib-border-subtle)]">
            {sorted.map((row) => (
              <li
                key={row.id}
                className="flex min-w-0 items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-[13px] font-medium text-[var(--ib-text-primary)]">
                    {row.email}
                  </p>
                  <p className="text-xs text-[var(--ib-text-muted)]">
                    {row.displayName ? `${row.displayName} · ` : null}
                    {row.role}
                  </p>
                </div>
                <Badge tone={row.isActive ? "positive" : "neutral"}>
                  {row.isActive ? "Active" : "Inactive"}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

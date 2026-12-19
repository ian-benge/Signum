"use client";

import { useState } from "react";
import { ArrowRight, ShieldCheck, UserRound } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { AccessFrame } from "@/components/ui/AccessFrame";
import { sanitizeAuthenticatedDestination } from "@/lib/navigation/auth-destination";

type Message = {
  tone: "error" | "info";
  text: string;
};

type PendingAction = "password" | "workspace" | "admin" | "member" | null;

const inputClassName =
  "mt-1.5 h-11 w-full rounded-[4px] border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--fg)] placeholder:text-[var(--muted)] focus:border-[var(--accent)]";

export default function LoginClient({
  demoAvailable,
  passwordAvailable,
}: {
  demoAvailable: boolean;
  passwordAvailable: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeAuthenticatedDestination(searchParams.get("next"));
  const invited = searchParams.has("invited");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setPendingAction("password");
    setMessage(null);
    let openingWorkspace = false;
    try {
      if (!passwordAvailable) {
        setMessage({
          tone: "info",
          text: demoAvailable
            ? "Credential sign-in is unavailable in this local demo. Choose a demo role below."
            : "Credential sign-in is not configured. Contact a workspace administrator.",
        });
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        setMessage({
          tone: "error",
          text: error.status === 0
            ? "The sign-in service could not be reached. Try again in a moment."
            : "Sign-in failed. Check your credentials and try again.",
        });
        return;
      }
      setPendingAction("workspace");
      window.location.replace(nextPath);
      openingWorkspace = true;
    } catch {
      setMessage({
        tone: "error",
        text: "The sign-in service could not be reached. Your session was not changed.",
      });
    } finally {
      if (!openingWorkspace) setPendingAction(null);
    }
  }

  async function startDemo(role: "admin" | "member") {
    if (!demoAvailable) return;

    setPendingAction(role);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setMessage({
          tone: "error",
          text: data.error ?? "The demo session could not be started.",
        });
        return;
      }
      router.replace(nextPath);
      router.refresh();
    } catch {
      setMessage({
        tone: "error",
        text: "The demo session could not be started. Check the local server and try again.",
      });
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <AccessFrame
      eyebrow={demoAvailable ? "Local demo" : "Secure workspace"}
      title="Sign in"
      description={demoAvailable ? "Choose a role to explore the research desk." : "Use the account linked to your team invitation."}
      footer={demoAvailable ? "Demo sessions use simulated data only." : undefined}
      titleId="sign-in-title"
    >
      <div className="space-y-4">
        {invited ? (
          <div
            role="status"
            className="border border-[color-mix(in_oklab,var(--accent)_48%,var(--border))] bg-[color-mix(in_oklab,var(--accent)_10%,transparent)] px-3 py-2.5 text-sm text-[var(--fg)]"
          >
            Invitation accepted. Sign in to enter the workspace.
          </div>
        ) : null}

        {passwordAvailable ? (
          <form onSubmit={signIn}>
            <fieldset disabled={pendingAction !== null} className="space-y-3">
              <legend className="sr-only">Workspace credentials</legend>
              <div>
                <label
                  htmlFor="sign-in-email"
                  className="block text-xs font-medium text-[var(--muted)]"
                >
                  Email address
                </label>
                <input
                  id="sign-in-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputClassName}
                />
              </div>
              <div>
                <label
                  htmlFor="sign-in-password"
                  className="block text-xs font-medium text-[var(--muted)]"
                >
                  Password
                </label>
                <input
                  id="sign-in-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputClassName}
                />
              </div>
              <Button
                type="submit"
                variant="primary"
                disabled={pendingAction !== null}
                aria-busy={pendingAction === "password" || pendingAction === "workspace"}
                className="h-11 w-full"
              >
                {pendingAction === "workspace"
                  ? "Opening workspace…"
                  : pendingAction === "password" ? "Signing in…" : "Sign in"}
              </Button>
            </fieldset>
          </form>
        ) : !demoAvailable ? (
          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--background)] px-3 py-3">
            <p className="text-sm text-[var(--fg)]">
              Credential sign-in is unavailable.
            </p>
            <p
              id="sign-in-support"
              className="mt-1 text-xs leading-5 text-[var(--muted)]"
            >
              Contact a workspace administrator to verify access configuration.
            </p>
          </div>
        ) : null}

        {message ? (
          <p
            id="sign-in-message"
            className={
              message.tone === "error"
                ? "text-sm text-[var(--down)]"
                : "text-sm text-[var(--muted)]"
            }
            role={message.tone === "error" ? "alert" : "status"}
            aria-live={message.tone === "error" ? "assertive" : "polite"}
          >
            {message.text}
          </p>
        ) : null}

        {demoAvailable ? (
          <section aria-label="Local demo access" className="space-y-2.5">
            {([
              ["member", UserRound, "Markets, research and portfolio tools"],
              ["admin", ShieldCheck, "Member tools, team and data operations"],
            ] as const).map(([role, Icon, label]) => (
              <button
                key={role}
                type="button"
                aria-label={`Enter as ${role}`}
                disabled={pendingAction !== null}
                aria-busy={pendingAction === role}
                className="group flex min-h-16 w-full items-center gap-3 rounded-md border border-[var(--border)] bg-[var(--ib-surface-2)] p-3 text-left transition-colors hover:border-[var(--signum-500)] hover:bg-[var(--ib-surface-selected)] disabled:opacity-60"
                onClick={() => startDemo(role)}
              >
                <Icon aria-hidden className="size-[18px] shrink-0 text-[var(--signum-300)]" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {pendingAction === role ? "Starting…" : `Enter as ${role}`}
                  </span>
                  <span className="block text-xs leading-5 text-[var(--muted)]">{label}</span>
                </span>
                <ArrowRight aria-hidden className="ml-auto size-4 shrink-0 text-[var(--muted)] transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </section>
        ) : null}
      </div>
    </AccessFrame>
  );
}

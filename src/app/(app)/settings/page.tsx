import { Suspense } from "react";
import { SessionPanel } from "@/components/settings/SessionPanel";
import { TeamAccessPanel } from "@/components/settings/TeamAccessPanel";
import { ThemePreferenceControl } from "@/components/settings/ThemePreferenceControl";
import { PageHeader } from "@/components/ui/PageHeader";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { listTeamMembers, type TeamMember } from "@/lib/auth/team";
import { MARKET_TIME_ZONE } from "@/lib/utils/format";

export const metadata = {
  title: "Settings",
};

async function TeamSettings({ user }: { user: SessionUser }) {
  let members: TeamMember[] = [];
  let listError: string | null = null;
  try {
    members = await listTeamMembers(user);
  } catch (error) {
    listError =
      error instanceof Error ? error.message : "Unable to list desk members.";
  }
  return (
    <TeamAccessPanel
      initialMembers={members}
      demo={user.isDemo}
      listError={listError}
    />
  );
}

export default async function SettingsPage() {
  const user = await getSessionUser();

  return (
    <div className="min-w-0 space-y-3">
      <PageHeader title="Settings" />
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        {user ? (
          <SessionPanel
            email={user.email}
            role={user.role}
            isDemo={user.isDemo}
            timeZone={MARKET_TIME_ZONE}
          />
        ) : null}
        <ThemePreferenceControl />
      </div>
      {user?.role === "admin" ? (
        <Suspense
          fallback={
            <p
              role="status"
              className="py-3 text-sm text-[var(--ib-text-secondary)]"
            >
              Loading desk members…
            </p>
          }
        >
          <TeamSettings user={user} />
        </Suspense>
      ) : null}
    </div>
  );
}

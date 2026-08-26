import { SessionPanel } from "@/components/settings/SessionPanel";
import { TeamAccessPanel } from "@/components/settings/TeamAccessPanel";
import { ThemePreferenceControl } from "@/components/settings/ThemePreferenceControl";
import { PageHeader } from "@/components/ui/PageHeader";
import { getSessionUser } from "@/lib/auth/session";
import { listTeamMembers, type TeamMember } from "@/lib/auth/team";
import { MARKET_TIME_ZONE } from "@/lib/utils/format";

export const metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const user = await getSessionUser();
  const isAdmin = user?.role === "admin";

  let members: TeamMember[] = [];
  let listError: string | null = null;
  if (isAdmin && user) {
    try {
      members = await listTeamMembers(user);
    } catch (error) {
      listError =
        error instanceof Error ? error.message : "Unable to list desk members.";
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        description={
          isAdmin
            ? "Session, personal display preferences, and admin-only controls to add people to this desk."
            : "Session and personal display preferences for this browser."
        }
      />
      {user ? (
        <SessionPanel
          email={user.email}
          role={user.role}
          isDemo={user.isDemo}
          timeZone={MARKET_TIME_ZONE}
        />
      ) : null}
      <ThemePreferenceControl />
      {isAdmin && user ? (
        <TeamAccessPanel
          initialMembers={members}
          demo={user.isDemo}
          listError={listError}
        />
      ) : null}
    </div>
  );
}

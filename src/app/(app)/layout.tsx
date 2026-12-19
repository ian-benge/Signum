import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getSessionUser } from "@/lib/auth/session";
import { localLiveEnabled } from "@/lib/dev/live-data";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <AppShell
      role={user.role}
      email={user.email}
      isDemo={user.isDemo}
      localLive={localLiveEnabled()}
    >
      {children}
    </AppShell>
  );
}

import { redirect } from "next/navigation";
import { isDemoAuthEnabled } from "@/lib/auth/demo";
import { getSessionUser } from "@/lib/auth/session";
import AdminClient from "./AdminClient";

export function generateMetadata() {
  return {
    title: isDemoAuthEnabled() ? "Data Operations" : "Instrument queue",
  };
}

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "admin") redirect("/denied");

  return <AdminClient demoMode={isDemoAuthEnabled() || user.isDemo} />;
}

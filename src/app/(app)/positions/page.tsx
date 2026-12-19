import { PositionsWorkspace } from "@/components/positions/PositionsWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatePanel } from "@/components/ui/StatePanel";
import { requirePermission } from "@/lib/auth/authorize";
import { buildPositionsSnapshot } from "@/lib/positions/service";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { livePositionsSnapshot } from "@/lib/dev/live-positions-snapshot";

export const metadata = {
  title: "Positions",
};
export const dynamic = "force-dynamic";

export default async function PositionsPage({
  searchParams,
}: {
  searchParams: Promise<{ ticker?: string }>;
}) {
  const params = await searchParams;
  const candidate = params.ticker?.trim().toUpperCase();
  const initialTicker =
    candidate && /^[A-Z0-9.-]{1,16}$/.test(candidate) ? candidate : null;
  const user = await requirePermission("viewDashboard");
  const localLive = localLiveEnabled();

  let snapshot: Awaited<ReturnType<typeof buildPositionsSnapshot>>;
  try {
    snapshot = localLive
      ? await livePositionsSnapshot(user)
      : await buildPositionsSnapshot({ user, includeClosed: true, includeHistory: false });
  } catch {
    return (
      <div className="min-w-0 space-y-4">
        <PageHeader compact title="Positions" />
        <StatePanel
          kind="unavailable"
          title="Position blotter unavailable"
          description="The positions service could not be loaded for this session."
        />
      </div>
    );
  }

  return (
    <PositionsWorkspace initial={snapshot} initialTicker={initialTicker} localLive={localLive} />
  );
}

import { cache } from "react";
import { notFound } from "next/navigation";
import { ReportReader } from "@/components/reports/ReportReader";
import { formatEdition } from "@/components/reports/report-format";
import { StatePanel } from "@/components/ui/StatePanel";
import { requirePermission } from "@/lib/auth/authorize";
import { isDemoAuthEnabled } from "@/lib/auth/demo";
import { fixtureReports, getFixtureReport } from "@/lib/fixtures/reports";
import {
  getLiveReport,
  isLiveReportsAvailable,
  listLiveReports,
} from "@/lib/reports/live-reports";
import { resolveFirmId } from "@/lib/reports/run-on-demand";

export const dynamic = "force-dynamic";

const getDemoReport = cache(getFixtureReport);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("viewReports");
  const { id } = await params;
  const firmId = resolveFirmId(user.firmId);
  const report = isDemoAuthEnabled()
    ? getDemoReport(id)
    : isLiveReportsAvailable()
      ? await getLiveReport(id, firmId)
      : null;
  return {
    title: report
      ? `${formatEdition(report.edition)} report · ${report.tradingDate}`
      : `Report ${id}`,
  };
}

export default async function ReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("viewReports");
  const { id } = await params;
  if (isDemoAuthEnabled()) {
    const report = getDemoReport(id);
    if (!report) notFound();
    const sameDayEditions = fixtureReports.filter(
      (row) => row.tradingDate === report.tradingDate && row.id !== report.id,
    );
    return <ReportReader report={report} sameDayEditions={sameDayEditions} />;
  }
  if (!isLiveReportsAvailable()) {
    return (
      <StatePanel
        kind="unavailable"
        title="Report unavailable"
        description="A live report repository is not connected in this environment. Demo report content is never displayed as production research."
      />
    );
  }
  const firmId = resolveFirmId(user.firmId);
  const report = await getLiveReport(id, firmId);
  if (!report) notFound();
  const sameDayEditions = (
    await listLiveReports(
      {
        from: report.tradingDate,
        to: report.tradingDate,
      },
      firmId,
    ).catch(() => [])
  ).filter((row) => row.id !== report.id);

  return <ReportReader report={report} sameDayEditions={sameDayEditions} />;
}

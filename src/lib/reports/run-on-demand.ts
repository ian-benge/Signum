import { nanoid } from "nanoid";
import { reportGenerationLabel, type ReportGeneration } from "./generation";
import { AiOrchestration } from "@/lib/ai/orchestration";
import { fixturesEnabled } from "@/lib/api/http";
import { hasAnyAiCredentials } from "@/lib/desk-intel/models";
import { reportEmailDisabled } from "@/lib/email/policy";
import { loadFirmRecipients } from "@/lib/email/recipients";
import { getEnv, type Env } from "@/lib/env";
import { licenseAllowsEmailAttachment } from "@/lib/market-data/licensing";
import type { LicenseScope } from "@/lib/market-data/schemas";
import { createProviders } from "@/lib/providers/registry";
import { persistArchivedReport } from "@/lib/reports/archive-store";
import { DEFAULT_FIRM_UUID, type ReportEdition } from "@/lib/reports/editions";
import {
  MemoryReportJobStore,
  type ReportJobStore,
} from "@/lib/reports/job-store";
import { ReportPipeline } from "@/lib/reports/pipeline";
import { SupabaseReportJobStore } from "@/lib/reports/supabase-job-store";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { canCreateAdminClient, createAdminClient } from "@/lib/supabase/admin";

export type { FirmRecipient } from "@/lib/email/recipients";
export { loadFirmRecipients } from "@/lib/email/recipients";

export function resolveFirmId(sessionFirmId?: string | null): string {
  return sessionFirmId ?? getEnv().FIRM_ID ?? DEFAULT_FIRM_UUID;
}

/** Email only when the reports channel is on, plus recipients, Resend, and license. */
export function shouldSkipReportEmail(input: {
  recipientCount: number;
  env?: Env;
}): boolean {
  if (reportEmailDisabled()) return true;
  const env = input.env ?? getEnv();
  if (input.recipientCount === 0) return true;
  if (!env.RESEND_API_KEY) return true;
  return !licenseAllowsEmailAttachment(
    env.MARKET_DATA_LICENSE_SCOPE as LicenseScope,
  );
}

export function createReportJobStore(): ReportJobStore {
  if (canCreateAdminClient()) {
    return new SupabaseReportJobStore(createAdminClient());
  }
  return new MemoryReportJobStore();
}

export function hasLiveAiKeys(env: Env = getEnv()): boolean {
  return hasAnyAiCredentials(env);
}

export function shouldUseMockAi(
  env: Env = getEnv(),
  usingMocksAi?: boolean,
): boolean {
  return fixturesEnabled() || !hasLiveAiKeys(env) || Boolean(usingMocksAi);
}

export function createConfiguredReportPipeline(options: {
  store: ReportJobStore;
  skipEmail: boolean;
}): { pipeline: ReportPipeline; usedMockAi: boolean } {
  const providers = createProviders();
  const usedMockAi = shouldUseMockAi(getEnv(), providers.usingMocks.ai);
  const persist = canCreateAdminClient()
    ? async (input: Parameters<typeof persistArchivedReport>[0]) => {
        const result = await persistArchivedReport(input);
        return { reportId: result.reportId, archivePath: result.storagePath };
      }
    : undefined;

  const pipeline = new ReportPipeline({
    store: options.store,
    providers: {
      marketData: providers.marketData,
      news: providers.news,
      email: providers.email,
      ai: providers.ai,
    },
    orchestration: new AiOrchestration({ useMock: usedMockAi }),
    skipEmail: options.skipEmail,
    persistArchive: persist,
  });

  return { pipeline, usedMockAi };
}

export type OnDemandReportResult = {
  id: string;
  runId: string;
  status: string;
  demo: false;
  archivePath?: string;
  message: string;
};

function onDemandMessage(args: {
  status: string;
  usedMockAi: boolean;
  generation?: ReportGeneration;
  errorMessage?: string;
}): string {
  if (args.status === "failed") {
    return (
      args.errorMessage ??
      "Report generation failed. The job was recorded so it can be retried."
    );
  }
  if (args.status === "completed" || args.status === "partial") {
    const status =
      args.status === "partial"
        ? "Brief completed with warnings."
        : "Brief completed.";
    return status + " " + reportGenerationLabel(args.generation) + ".";
  }
  if (args.usedMockAi)
    return "Report queued for deterministic analysis with simulated editing.";
  return "Report request accepted and is running through the live pipeline.";
}

export async function runOnDemandReport(input: {
  edition: ReportEdition;
  now?: Date;
}): Promise<OnDemandReportResult> {
  const now = input.now ?? new Date();
  const firmId = resolveFirmId();
  const store = createReportJobStore();
  const tradingDate = chicagoDateString(now);
  const scheduledAt = now.toISOString();
  const recipients = await loadFirmRecipients(firmId);
  const skipEmail = shouldSkipReportEmail({
    recipientCount: recipients.length,
  });
  const { pipeline, usedMockAi } = createConfiguredReportPipeline({
    store,
    skipEmail,
  });

  const result = await pipeline.run({
    firmId,
    edition: input.edition,
    tradingDate,
    idempotencyKey: `on_demand:${firmId}:${tradingDate}:${input.edition}:${nanoid()}`,
    collectAfter: scheduledAt,
    publishAfter: scheduledAt,
    scheduledAt,
    now,
    useFixtures: fixturesEnabled(),
    recipients: skipEmail ? undefined : recipients,
    archiveUrlBase: `${getEnv().NEXT_PUBLIC_APP_URL}/reports`,
  });

  const runId = result.run.id;
  const status = result.run.status;
  const id = result.reportId ?? runId;
  return {
    id,
    runId,
    status,
    demo: false,
    archivePath: result.archivePath,
    message: onDemandMessage({
      status,
      usedMockAi,
      generation: result.document?.generation,
      errorMessage: result.run.errorMessage,
    }),
  };
}

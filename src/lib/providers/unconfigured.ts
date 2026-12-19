/**
 * Production-safe stubs for optional provider slots.
 * Unlike mocks, these never fabricate market/research data and never write demos.
 * Operations either return empty results or a clear "not configured" failure.
 */

import type {
  AiProvider,
  CorporateEventsProvider,
  EmailProvider,
  MacroDataProvider,
  MarketDataProvider,
  NewsProvider,
} from "@/lib/providers/interfaces";
import type {
  AiResult,
  DeliveryResult,
  NormalizedBar,
  NormalizedBreadth,
  NormalizedCalendarEvent,
  NormalizedEarningsEvent,
  NormalizedFiling,
  NormalizedMacroPoint,
  NormalizedMover,
  NormalizedNewsItem,
  NormalizedQuote,
  ReportEmailRequest,
  TransactionalEmailRequest,
} from "@/lib/providers/types";

function notConfigured(slot: string): Error {
  return new Error(
    `${slot} provider is not configured (missing credentials).`,
  );
}

export class UnconfiguredMarketDataProvider implements MarketDataProvider {
  async getQuotes(): Promise<NormalizedQuote[]> {
    return [];
  }
  async getTimeSeries(): Promise<NormalizedBar[]> {
    return [];
  }
  async getMarketBreadth(): Promise<NormalizedBreadth | null> {
    return null;
  }
  async getTopMovers(): Promise<NormalizedMover[]> {
    return [];
  }
}

export class UnconfiguredNewsProvider implements NewsProvider {
  async search(): Promise<NormalizedNewsItem[]> {
    return [];
  }
}

export class UnconfiguredMacroDataProvider implements MacroDataProvider {
  async getSeries(): Promise<NormalizedMacroPoint[]> {
    return [];
  }
  async getEconomicCalendar(): Promise<NormalizedCalendarEvent[]> {
    return [];
  }
}

export class UnconfiguredCorporateEventsProvider
  implements CorporateEventsProvider
{
  async getEarnings(): Promise<NormalizedEarningsEvent[]> {
    return [];
  }
  async getFilings(): Promise<NormalizedFiling[]> {
    return [];
  }
}

export class UnconfiguredAiProvider implements AiProvider {
  async generateStructured<T>(): Promise<AiResult<T>> {
    throw notConfigured("ai");
  }
}

function unconfiguredDelivery(
  recipientCount: number,
  emails: string[],
): DeliveryResult {
  return {
    ok: false,
    providerName: "email-unconfigured",
    messageIds: [],
    attempted: recipientCount,
    succeeded: 0,
    failed: recipientCount,
    errors: emails.map((email) => ({
      recipient: email,
      message: "Email provider is not configured (RESEND_API_KEY missing).",
    })),
  };
}

export class UnconfiguredEmailProvider implements EmailProvider {
  async sendReport(request: ReportEmailRequest): Promise<DeliveryResult> {
    return unconfiguredDelivery(
      request.recipients.length,
      request.recipients.map((recipient) => recipient.email),
    );
  }

  async sendTransactional(
    request: TransactionalEmailRequest,
  ): Promise<DeliveryResult> {
    return unconfiguredDelivery(
      request.recipients.length,
      request.recipients.map((recipient) => recipient.email),
    );
  }
}

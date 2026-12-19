export const CLOSED_HISTORY_PAGE_SIZE = 25;

export type ClosedTradeHistoryPage = {
  total: number;
  trades: Array<{
    id: string;
    ticker: string;
    side: "long" | "short";
    entryDate: string;
    closeDate: string | null;
    quantity: number;
    realizedPnl: number | null;
    currency: string;
    imported: boolean;
  }>;
};

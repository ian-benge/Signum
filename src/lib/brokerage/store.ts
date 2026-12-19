import type { SessionUser } from "@/lib/auth/session";
import type { PositionRecord } from "@/lib/positions/types";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  canCreateAdminClient,
  createAdminClient,
} from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { BrokerageError } from "./errors";
import {
  brokerageBookTitle,
  maskAccountNumber,
} from "./normalize";
import type {
  BrokerageConnectionStatus,
  BrokerageConnectionView,
  BrokerageSnapshot,
  SnapTradeUserCreds,
  SyncedPositionRow,
} from "./types";
import {
  HISTORY_EXTERNAL_PREFIX,
  type ImportedClosedLot,
} from "./history";

type SnaptradeUserRow = {
  user_id: string;
  firm_id: string;
  snaptrade_user_id: string;
  user_secret: string;
};

type ConnectionRow = {
  id: string;
  user_id: string;
  firm_id: string;
  snaptrade_authorization_id: string;
  brokerage_slug: string;
  brokerage_name: string;
  status: BrokerageConnectionStatus;
  last_sync_at: string | null;
  last_sync_error: string | null;
};

type AccountRow = {
  id: string;
  connection_id: string;
  user_id: string;
  snaptrade_account_id: string;
  name: string;
  number_masked: string | null;
  account_type: string | null;
  book_id: string | null;
  last_sync_at: string | null;
};

type AccountWithBook = AccountRow & {
  position_books: { removed_brokerage_account_id: string | null } | null;
};

export type StoredBrokerageConnection = {
  id: string;
  userId: string;
  firmId: string;
  snaptradeAuthorizationId: string;
  brokerageSlug: string;
  brokerageName: string;
  status: BrokerageConnectionStatus;
  lastSyncAt: string | null;
  lastSyncError: string | null;
};

export type StoredBrokerageAccount = {
  id: string;
  connectionId: string;
  userId: string;
  snaptradeAccountId: string;
  name: string;
  numberMasked: string | null;
  accountType: string | null;
  bookId: string | null;
  lastSyncAt: string | null;
};

const CONNECTION_SELECT =
  "id, user_id, firm_id, snaptrade_authorization_id, brokerage_slug, brokerage_name, status, last_sync_at, last_sync_error";

const ACCOUNT_SELECT =
  "id, connection_id, user_id, snaptrade_account_id, name, number_masked, account_type, book_id, last_sync_at";
const ACCOUNT_WITH_BOOK_SELECT =
  `${ACCOUNT_SELECT}, position_books(removed_brokerage_account_id)`;

const ALERT_POSITION_SELECT =
  "id, firm_id, ticker, asset_type, side, quantity, multiplier, entry_price, entry_date, currency, strategy, notes, status, close_price, close_date, closed_at, created_by, book_id, source, brokerage_account_id, external_id, brokerage_name, fees, created_at, updated_at";

async function brokerageDb() {
  if (canCreateAdminClient()) return createAdminClient();
  return createClient();
}

function asFinite(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function mapAlertPosition(row: Record<string, unknown>): PositionRecord {
  return {
    id: String(row.id),
    firmId: String(row.firm_id),
    ticker: String(row.ticker ?? "").toUpperCase(),
    assetType:
      row.asset_type === "etf" ||
      row.asset_type === "option" ||
      row.asset_type === "future" ||
      row.asset_type === "crypto" ||
      row.asset_type === "other"
        ? row.asset_type
        : "equity",
    side: row.side === "short" ? "short" : "long",
    quantity: asFinite(row.quantity) ?? 0,
    multiplier: asFinite(row.multiplier) ?? 1,
    entryPrice: asFinite(row.entry_price) ?? 0,
    entryDate: String(row.entry_date ?? "").slice(0, 10),
    currency: String(row.currency ?? "USD"),
    strategy: row.strategy ? String(row.strategy) : null,
    notes: row.notes ? String(row.notes) : null,
    status: row.status === "closed" ? "closed" : "open",
    closePrice: asFinite(row.close_price),
    closeDate: row.close_date ? String(row.close_date).slice(0, 10) : null,
    closedAt: row.closed_at ? String(row.closed_at) : null,
    createdBy: row.created_by ? String(row.created_by) : null,
    bookId: row.book_id ? String(row.book_id) : null,
    source: row.source === "snaptrade" ? "snaptrade" : "manual",
    brokerageAccountId: row.brokerage_account_id
      ? String(row.brokerage_account_id)
      : null,
    externalId: row.external_id ? String(row.external_id) : null,
    brokerageName: row.brokerage_name ? String(row.brokerage_name) : null,
    fees: asFinite(row.fees) ?? 0,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

function mapConnection(row: ConnectionRow): StoredBrokerageConnection {
  return {
    id: row.id,
    userId: row.user_id,
    firmId: row.firm_id,
    snaptradeAuthorizationId: row.snaptrade_authorization_id,
    brokerageSlug: row.brokerage_slug,
    brokerageName: row.brokerage_name,
    status: row.status,
    lastSyncAt: row.last_sync_at,
    lastSyncError: row.last_sync_error,
  };
}

function mapAccount(row: AccountRow): StoredBrokerageAccount {
  return {
    id: row.id,
    connectionId: row.connection_id,
    userId: row.user_id,
    snaptradeAccountId: row.snaptrade_account_id,
    name: row.name,
    numberMasked: row.number_masked,
    accountType: row.account_type,
    bookId: row.book_id,
    lastSyncAt: row.last_sync_at,
  };
}

export async function loadSnapTradeCreds(
  user: SessionUser,
): Promise<SnapTradeUserCreds | null> {
  if (!user.firmId) return null;
  const supabase = await brokerageDb();
  const { data, error } = await supabase
    .from("snaptrade_users")
    .select("snaptrade_user_id, user_secret")
    .eq("user_id", user.id)
    .eq("firm_id", user.firmId)
    .maybeSingle();
  if (error) throw new BrokerageError("Unable to read the brokerage mapping.", 503);
  if (!data) return null;
  const row = data as Pick<SnaptradeUserRow, "snaptrade_user_id" | "user_secret">;
  return { userId: row.snaptrade_user_id, userSecret: row.user_secret };
}

export async function saveSnapTradeCreds(
  user: SessionUser,
  creds: SnapTradeUserCreds,
): Promise<void> {
  if (!user.firmId) throw new BrokerageError("No firm is associated with this session.", 400);
  const supabase = await brokerageDb();
  const { error } = await supabase.from("snaptrade_users").upsert({
    user_id: user.id,
    firm_id: user.firmId,
    snaptrade_user_id: creds.userId,
    user_secret: creds.userSecret,
  });
  if (error) {
    throw new BrokerageError("Unable to store the SnapTrade user mapping.", 500);
  }
}

export async function listStoredConnections(
  user: SessionUser,
  ownerId = user.id,
): Promise<StoredBrokerageConnection[]> {
  if (!user.firmId) return [];
  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("brokerage_connections")
      .select(CONNECTION_SELECT)
      .eq("firm_id", user.firmId)
      .eq("user_id", ownerId)
      .order("created_at")
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load brokerage connections.", 503);
    return data as ConnectionRow[];
  });
  return rows.map(mapConnection);
}

export async function listStoredAccounts(
  user: SessionUser,
  ownerId = user.id,
): Promise<StoredBrokerageAccount[]> {
  if (!user.firmId) return [];
  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("brokerage_accounts")
      .select(ACCOUNT_WITH_BOOK_SELECT)
      .eq("firm_id", user.firmId)
      .eq("user_id", ownerId)
      .order("name")
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load brokerage accounts.", 503);
    return data as unknown as AccountWithBook[];
  });
  return rows
    .filter((row) => !row.position_books?.removed_brokerage_account_id)
    .map(mapAccount);
}

export async function listRemovedBrokerageBooks(
  user: SessionUser,
  ownerId = user.id,
): Promise<{ id: string; accountId: string }[]> {
  if (!user.firmId) return [];
  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("position_books")
      .select("id, removed_brokerage_account_id")
      .eq("firm_id", user.firmId)
      .eq("owner_id", ownerId)
      .not("removed_brokerage_account_id", "is", null)
      .order("id")
      .range(from, to);
    if (error || !data) {
      throw new BrokerageError("Unable to load removed brokerage accounts.", 503);
    }
    return data as { id: string; removed_brokerage_account_id: string }[];
  });
  return rows.map((row) => ({ id: row.id, accountId: row.removed_brokerage_account_id }));
}

export async function listRemovedBrokerageAccountIds(
  user: SessionUser,
): Promise<Set<string>> {
  return new Set((await listRemovedBrokerageBooks(user)).map((book) => book.accountId));
}

export async function removeStoredBrokerageAccount(
  user: SessionUser,
  bookId: string,
): Promise<void> {
  if (!user.firmId || user.isDemo) {
    throw new BrokerageError("Removing an account requires a live workspace.", 400);
  }
  const supabase = await brokerageDb();
  const { data: account, error: lookupError } = await supabase
    .from("brokerage_accounts")
    .select("snaptrade_account_id")
    .eq("firm_id", user.firmId)
    .eq("user_id", user.id)
    .eq("book_id", bookId)
    .maybeSingle();
  if (lookupError) throw new BrokerageError("Unable to look up the brokerage account.", 503);
  if (!account) throw new BrokerageError("Linked brokerage account not found.", 404);

  const { data: book, error } = await supabase
    .from("position_books")
    .update({ removed_brokerage_account_id: account.snaptrade_account_id })
    .eq("firm_id", user.firmId)
    .eq("owner_id", user.id)
    .eq("id", bookId)
    .select("id")
    .maybeSingle();
  if (error || !book) {
    throw new BrokerageError("Unable to remove the brokerage account.", 503);
  }
}

export async function loadStoredConnection(
  user: SessionUser,
  id: string,
): Promise<StoredBrokerageConnection> {
  if (!user.firmId) throw new BrokerageError("No firm is associated with this session.", 400);
  const supabase = await brokerageDb();
  const { data, error } = await supabase
    .from("brokerage_connections")
    .select(CONNECTION_SELECT)
    .eq("id", id)
    .eq("firm_id", user.firmId)
    .maybeSingle();
  if (error || !data) {
    throw new BrokerageError("Brokerage connection not found.", 404);
  }
  return mapConnection(data as ConnectionRow);
}

export function toBrokerageSnapshot(
  configured: boolean,
  connectable: boolean,
  connections: StoredBrokerageConnection[],
  accounts: StoredBrokerageAccount[],
): BrokerageSnapshot {
  const byConnection = new Map<string, StoredBrokerageAccount[]>();
  for (const account of accounts) {
    const list = byConnection.get(account.connectionId) ?? [];
    list.push(account);
    byConnection.set(account.connectionId, list);
  }
  const views: BrokerageConnectionView[] = connections.map((connection) => ({
    id: connection.id,
    brokerageSlug: connection.brokerageSlug,
    brokerageName: connection.brokerageName,
    status: connection.status,
    lastSyncAt: connection.lastSyncAt,
    lastSyncError: connection.lastSyncError,
    accounts: (byConnection.get(connection.id) ?? []).map((account) => ({
      id: account.id,
      name: account.name,
      numberMasked: account.numberMasked,
      bookId: account.bookId,
      lastSyncAt: account.lastSyncAt,
    })),
  }));
  return { configured, connectable, connections: views };
}

export async function upsertStoredConnection(
  user: SessionUser,
  input: {
    snaptradeAuthorizationId: string;
    brokerageSlug: string;
    brokerageName: string;
    status: BrokerageConnectionStatus;
  },
): Promise<StoredBrokerageConnection> {
  if (!user.firmId) throw new BrokerageError("No firm is associated with this session.", 400);
  const supabase = await brokerageDb();
  const { data: existing, error: lookupError } = await supabase
    .from("brokerage_connections")
    .select("id")
    .eq("firm_id", user.firmId)
    .eq("user_id", user.id)
    .eq("snaptrade_authorization_id", input.snaptradeAuthorizationId)
    .maybeSingle();
  if (lookupError) throw new BrokerageError("Unable to look up the brokerage connection.", 503);
  if (existing) {
    const { data, error } = await supabase
      .from("brokerage_connections")
      .update({
        brokerage_slug: input.brokerageSlug,
        brokerage_name: input.brokerageName,
        status: input.status,
      })
      .eq("id", existing.id)
      .eq("user_id", user.id)
      .select(CONNECTION_SELECT)
      .single();
    if (error || !data) {
      throw new BrokerageError("Unable to update the brokerage connection.", 500);
    }
    return mapConnection(data as ConnectionRow);
  }
  const { data, error } = await supabase
    .from("brokerage_connections")
    .insert({
      user_id: user.id,
      firm_id: user.firmId,
      snaptrade_authorization_id: input.snaptradeAuthorizationId,
      brokerage_slug: input.brokerageSlug,
      brokerage_name: input.brokerageName,
      status: input.status,
    })
    .select(CONNECTION_SELECT)
    .single();
  if (error || !data) {
    throw new BrokerageError("Unable to save the brokerage connection.", 500);
  }
  return mapConnection(data as ConnectionRow);
}

export async function markConnectionSync(
  user: SessionUser,
  connectionId: string,
  input: {
    error?: string | null;
    status?: BrokerageConnectionStatus;
    pending?: boolean;
  },
): Promise<void> {
  const supabase = await brokerageDb();
  await supabase
    .from("brokerage_connections")
    .update({
      ...(input.pending
        ? {}
        : { last_sync_at: new Date().toISOString() }),
      last_sync_error: input.pending
        ? (input.error ?? "Holdings are still importing from the brokerage.")
        : (input.error ?? null),
      ...(input.status ? { status: input.status } : {}),
    })
    .eq("id", connectionId)
    .eq("user_id", user.id);
}

async function ensureBrokerageBook(
  user: SessionUser,
  title: string,
): Promise<string> {
  if (!user.firmId) throw new BrokerageError("No firm is associated with this session.", 400);
  const supabase = await brokerageDb();
  const existing = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("position_books")
      .select("id, title, sort_order")
      .eq("firm_id", user.firmId)
      .eq("owner_id", user.id)
      .is("removed_brokerage_account_id", null)
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load brokerage books.", 503);
    return data;
  });
  const match = existing.find(
    (row) => String(row.title).toLowerCase() === title.toLowerCase(),
  );
  if (match?.id) return match.id as string;

  const sortOrder =
    existing.reduce((max, row) => Math.max(max, Number(row.sort_order) || 0), -1) + 1;
  const { data, error } = await supabase
    .from("position_books")
    .insert({
      firm_id: user.firmId,
      owner_id: user.id,
      title,
      source: "snaptrade",
      sort_order: sortOrder,
    })
    .select("id")
    .single();
  if (!error && data?.id) return data.id as string;
  if (error?.code === "23505") {
    const { data: retry } = await supabase
      .from("position_books")
      .select("id")
      .eq("firm_id", user.firmId)
      .eq("owner_id", user.id)
      .is("removed_brokerage_account_id", null)
      .ilike("title", title)
      .maybeSingle();
    if (retry?.id) return retry.id as string;
  }
  throw new BrokerageError("Unable to create a book for the brokerage account.", 500);
}

export async function upsertStoredAccount(
  user: SessionUser,
  connection: StoredBrokerageConnection,
  input: {
    snaptradeAccountId: string;
    name: string;
    number: string;
    accountType: string | null;
    totalValue: number | null;
  },
): Promise<StoredBrokerageAccount | null> {
  if (!user.firmId) throw new BrokerageError("No firm is associated with this session.", 400);
  const supabase = await brokerageDb();
  const masked = maskAccountNumber(input.number);
  const { data: existing, error: lookupError } = await supabase
    .from("brokerage_accounts")
    .select(ACCOUNT_WITH_BOOK_SELECT)
    .eq("firm_id", user.firmId)
    .eq("user_id", user.id)
    .eq("snaptrade_account_id", input.snaptradeAccountId)
    .maybeSingle();
  if (lookupError) throw new BrokerageError("Unable to look up the brokerage account.", 503);

  const account = existing as unknown as AccountWithBook | null;
  if (account?.position_books?.removed_brokerage_account_id) return null;
  let bookId = account?.book_id ?? null;
  if (!bookId) {
    bookId = await ensureBrokerageBook(
      user,
      brokerageBookTitle(connection.brokerageName, input.name, masked),
    );
  }
  const { data: activeBook, error: bookError } = await supabase
    .from("position_books")
    .update({
      source: "snaptrade",
      ...(input.totalValue != null ? { account_value: input.totalValue } : {}),
    })
    .eq("id", bookId)
    .eq("owner_id", user.id)
    .is("removed_brokerage_account_id", null)
    .select("id")
    .maybeSingle();
  if (bookError) throw new BrokerageError("Unable to update the brokerage book.", 503);
  if (!activeBook) return null;

  const payload = {
    connection_id: connection.id,
    user_id: user.id,
    firm_id: user.firmId,
    snaptrade_account_id: input.snaptradeAccountId,
    name: input.name,
    number_masked: masked,
    account_type: input.accountType,
    book_id: bookId,
    last_sync_at: new Date().toISOString(),
  };

  if (existing) {
    const { data, error } = await supabase
      .from("brokerage_accounts")
      .update(payload)
      .eq("id", existing.id)
      .eq("firm_id", user.firmId)
      .eq("user_id", user.id)
      .select(ACCOUNT_SELECT)
      .single();
    if (error || !data) {
      throw new BrokerageError("Unable to update the brokerage account.", 500);
    }
    return mapAccount(data as AccountRow);
  }

  const { data, error } = await supabase
    .from("brokerage_accounts")
    .insert(payload)
    .select(ACCOUNT_SELECT)
    .single();
  if (error || !data) {
    throw new BrokerageError("Unable to save the brokerage account.", 500);
  }
  return mapAccount(data as AccountRow);
}

export async function listOpenSyncedPositions(
  user: SessionUser,
  brokerageAccountId: string,
): Promise<SyncedPositionRow[]> {
  if (!user.firmId) return [];
  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("positions")
      .select("id, ticker, quantity, entry_price, entry_date, external_id")
      .eq("firm_id", user.firmId)
      .eq("brokerage_account_id", brokerageAccountId)
      .eq("source", "snaptrade")
      .eq("status", "open")
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load synced positions.", 503);
    return data;
  });
  return rows.map((row) => ({
    id: String(row.id),
    ticker: String(row.ticker),
    quantity: Number(row.quantity),
    entryPrice: Number(row.entry_price),
    entryDate: String(row.entry_date).slice(0, 10),
    status: "open",
    externalId: row.external_id ? String(row.external_id) : null,
    brokerageAccountId,
  }));
}

export async function listManualOpenKeys(
  user: SessionUser,
  bookId: string,
): Promise<Set<string>> {
  if (!user.firmId) return new Set();
  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("positions")
      .select("ticker, side")
      .eq("firm_id", user.firmId)
      .eq("book_id", bookId)
      .eq("source", "manual")
      .eq("status", "open")
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load manual positions.", 503);
    return data;
  });
  const keys = new Set<string>();
  for (const row of rows) {
    keys.add(`${String(row.ticker).toUpperCase()}:${row.side}`);
  }
  return keys;
}

export type UpsertSyncedResult = {
  inserted: boolean;
  position: PositionRecord;
};

export async function upsertSyncedPosition(
  user: SessionUser,
  account: StoredBrokerageAccount,
  connection: StoredBrokerageConnection,
  holding: {
    externalId: string;
    ticker: string;
    assetType: string;
    side: string;
    quantity: number;
    multiplier: number;
    entryPrice: number;
    currency: string;
  },
  existingId?: string,
): Promise<UpsertSyncedResult | null> {
  if (!user.firmId || !account.bookId) return null;
  const supabase = await brokerageDb();
  const payload = {
    ticker: holding.ticker,
    asset_type: holding.assetType,
    side: holding.side,
    quantity: holding.quantity,
    multiplier: holding.multiplier,
    entry_price: holding.entryPrice,
    currency: holding.currency,
    source: "snaptrade",
    brokerage_account_id: account.id,
    external_id: holding.externalId,
    brokerage_name: connection.brokerageName,
    book_id: account.bookId,
    created_by: user.id,
    status: "open",
  };
  if (existingId) {
    const { data, error } = await supabase
      .from("positions")
      .update({
        ticker: payload.ticker,
        asset_type: payload.asset_type,
        side: payload.side,
        quantity: payload.quantity,
        multiplier: payload.multiplier,
        entry_price: payload.entry_price,
        currency: payload.currency,
        brokerage_name: payload.brokerage_name,
      })
      .eq("id", existingId)
      .eq("firm_id", user.firmId)
      .eq("status", "open")
      .select(ALERT_POSITION_SELECT)
      .maybeSingle();
    if (error) {
      throw new BrokerageError("Unable to update a synced position.", 500);
    }
    return data
      ? { inserted: false, position: mapAlertPosition(data as Record<string, unknown>) }
      : null;
  }
  const { data, error } = await supabase
    .from("positions")
    .insert({
      ...payload,
      firm_id: user.firmId,
      entry_date: chicagoDateString(new Date()),
    })
    .select(ALERT_POSITION_SELECT)
    .single();
  if (error || !data) {
    throw new BrokerageError("Unable to import a synced position.", 500);
  }
  return {
    inserted: true,
    position: mapAlertPosition(data as Record<string, unknown>),
  };
}

export async function loadSyncedPositionRecord(
  user: SessionUser,
  positionId: string,
): Promise<PositionRecord | null> {
  if (!user.firmId) return null;
  const supabase = await brokerageDb();
  const { data, error } = await supabase
    .from("positions")
    .select(ALERT_POSITION_SELECT)
    .eq("id", positionId)
    .eq("firm_id", user.firmId)
    .maybeSingle();
  if (error || !data) return null;
  return mapAlertPosition(data as Record<string, unknown>);
}

export async function listConnectedBrokerageUserIds(): Promise<string[]> {
  if (!canCreateAdminClient()) return [];
  const supabase = createAdminClient();
  const rows = await fetchAllRows(async (from, to) => {
    const { data, error } = await supabase
      .from("brokerage_connections")
      .select("user_id")
      .eq("status", "connected")
      .order("id")
      .range(from, to);
    if (error || !data) throw new BrokerageError("Unable to load connected users.", 503);
    return data;
  });
  return [...new Set(rows.map((row) => String(row.user_id ?? "")).filter(Boolean))];
}

type ImportedHistoryRow = {
  id: string;
  external_id: string;
  quantity: number | string;
  entry_price: number | string;
  close_price: number | string;
  fees: number | string;
};

export async function listImportedHistoryLots(
  user: SessionUser,
  brokerageAccountId: string,
): Promise<Map<string, ImportedHistoryRow>> {
  if (!user.firmId) return new Map();
  const supabase = await brokerageDb();
  const data = await fetchAllRows(async (from, to) => {
    const { data: page, error } = await supabase
      .from("positions")
      .select("id, external_id, quantity, entry_price, close_price, fees")
      .eq("firm_id", user.firmId)
      .eq("brokerage_account_id", brokerageAccountId)
      .eq("source", "snaptrade")
      .like("external_id", `${HISTORY_EXTERNAL_PREFIX}%`)
      .order("id", { ascending: true })
      .range(from, to);
    if (error || !page) throw new BrokerageError("Unable to load imported history.", 503);
    return page;
  });
  return new Map((data as ImportedHistoryRow[]).map((row) => [row.external_id, row]));
}

const HISTORY_INSERT_BATCH = 100;
const HISTORY_UPDATE_CONCURRENCY = 12;

function sameStoredLotValue(saved: number | string, incoming: number): boolean {
  // Lot amounts are numeric(..., 8) in Postgres; FIFO can prorate fees
  // beyond that precision. Don't write back a change rounding won't retain.
  return Number(saved).toFixed(8) === incoming.toFixed(8);
}

export async function saveImportedClosedLots(
  user: SessionUser,
  account: StoredBrokerageAccount,
  connection: StoredBrokerageConnection,
  lots: ImportedClosedLot[],
): Promise<{ imported: number; updated: number; skipped: number }> {
  const totals = { imported: 0, updated: 0, skipped: 0 };
  const firmId = user.firmId;
  const bookId = account.bookId;
  if (!firmId || !bookId || !lots.length) return totals;
  const supabase = await brokerageDb();
  const existing = await listImportedHistoryLots(user, account.id);
  const rows = lots.map((lot) => ({
    firm_id: firmId,
    created_by: user.id,
    ticker: lot.ticker,
    asset_type: lot.assetType,
    side: lot.side,
    quantity: lot.quantity,
    multiplier: lot.multiplier,
    entry_price: lot.entryPrice,
    entry_date: lot.entryDate,
    currency: lot.currency,
    notes: `Imported from ${connection.brokerageName} history`,
    source: "snaptrade",
    brokerage_account_id: account.id,
    external_id: lot.externalId,
    brokerage_name: connection.brokerageName,
    book_id: bookId,
    status: "closed",
    close_price: lot.closePrice,
    close_date: lot.closeDate,
    closed_at: lot.closedAt,
    fees: lot.fees,
  }));
  const newRows: typeof rows = [];
  const changedRows: { id: string; row: (typeof rows)[number] }[] = [];
  for (const row of rows) {
    const saved = existing.get(row.external_id);
    if (!saved) {
      newRows.push(row);
    } else if (
      !sameStoredLotValue(saved.quantity, row.quantity) ||
      !sameStoredLotValue(saved.entry_price, row.entry_price) ||
      !sameStoredLotValue(saved.close_price, row.close_price) ||
      !sameStoredLotValue(saved.fees, row.fees)
    ) {
      changedRows.push({ id: saved.id, row });
    }
  }

  for (let start = 0; start < newRows.length; start += HISTORY_INSERT_BATCH) {
    const batch = newRows.slice(start, start + HISTORY_INSERT_BATCH);
    const { error } = await supabase.from("positions").insert(batch);
    if (!error) {
      totals.imported += batch.length;
      continue;
    }
    if (error.code !== "23505") {
      throw new BrokerageError("Unable to save a batch of past trades.", 500);
    }
    // The partial history identity index protects retries and overlapping imports.
    // A conflicting bulk insert writes nothing, so try those rows individually.
    for (const row of batch) {
      const { error: rowError } = await supabase.from("positions").insert(row);
      if (!rowError) totals.imported += 1;
      else if (rowError.code === "23505") totals.skipped += 1;
      else throw new BrokerageError("Unable to save a past trade.", 500);
    }
  }

  for (let start = 0; start < changedRows.length; start += HISTORY_UPDATE_CONCURRENCY) {
    const results = await Promise.all(changedRows.slice(start, start + HISTORY_UPDATE_CONCURRENCY).map(
      ({ id, row }) => supabase
        .from("positions")
        .update({
          quantity: row.quantity,
          entry_price: row.entry_price,
          close_price: row.close_price,
          fees: row.fees,
        }, { count: "exact" })
        .eq("id", id)
        .eq("firm_id", firmId)
        .eq("brokerage_account_id", account.id)
        .eq("source", "snaptrade"),
    ));
    for (const { error, count } of results) {
      if (error || count !== 1) {
        throw new BrokerageError("Unable to update an imported past trade.", 500);
      }
      totals.updated += 1;
    }
  }
  return totals;
}

export async function updateBookImportedFees(
  user: SessionUser,
  bookId: string,
  fees: number,
): Promise<void> {
  if (!user.firmId || !bookId) return;
  const supabase = await brokerageDb();
  await supabase
    .from("position_books")
    .update({ fees: fees > 0 ? fees : 0 })
    .eq("id", bookId)
    .eq("owner_id", user.id);
}

export async function closeSyncedPosition(
  user: SessionUser,
  position: SyncedPositionRow,
  closePrice: number,
): Promise<void> {
  if (!user.firmId) return;
  const supabase = await brokerageDb();
  const closeDate = chicagoDateString(new Date());
  const price = closePrice > 0 ? closePrice : position.entryPrice;
  const { error } = await supabase
    .from("positions")
    .update({
      status: "closed",
      close_price: price,
      close_date: closeDate,
      closed_at: new Date().toISOString(),
    })
    .eq("id", position.id)
    .eq("firm_id", user.firmId)
    .eq("status", "open");
  if (error) {
    throw new BrokerageError("Unable to close a departed brokerage holding.", 500);
  }
}

export async function deleteSyncedPosition(
  user: SessionUser,
  position: SyncedPositionRow,
): Promise<void> {
  if (!user.firmId) return;
  const supabase = await brokerageDb();
  const { error } = await supabase
    .from("positions")
    .delete()
    .eq("id", position.id)
    .eq("firm_id", user.firmId)
    .eq("source", "snaptrade")
    .eq("status", "open");
  if (error) {
    throw new BrokerageError("Unable to remove a departed brokerage holding.", 500);
  }
}

const DELETE_CHUNK = 100;
// SQL NOT LIKE alone would also discard legacy placeholders with NULL identities.
const HOLDINGS_CLOSE_FILTER =
  `external_id.is.null,external_id.not.like."${HISTORY_EXTERNAL_PREFIX}%"`;

/** Drop holdings-sourced closed lots (not `hist:` FIFO fills). Those rows are
 *  placeholders closed at average cost when a SnapTrade holding disappeared. */
export async function deleteHoldingsSourcedClosedLots(
  user: SessionUser,
  brokerageAccountId: string,
  filter: {
    tickers?: string[];
    excludeTickers?: Iterable<string>;
  } = {},
): Promise<number> {
  if (!user.firmId) return 0;
  const tickerAllow =
    filter.tickers != null
      ? new Set(filter.tickers.map((ticker) => ticker.toUpperCase()))
      : null;
  if (tickerAllow && tickerAllow.size === 0) return 0;
  const tickerDeny = new Set(
    [...(filter.excludeTickers ?? [])].map((ticker) => ticker.toUpperCase()),
  );

  const supabase = await brokerageDb();
  const rows = await fetchAllRows(async (from, to) => {
    const { data: page, error } = await supabase
      .from("positions")
      .select("id, ticker, external_id")
      .eq("firm_id", user.firmId)
      .eq("brokerage_account_id", brokerageAccountId)
      .eq("source", "snaptrade")
      .eq("status", "closed")
      .or(HOLDINGS_CLOSE_FILTER)
      .order("id", { ascending: true })
      .range(from, to);
    if (error || !page) throw new BrokerageError("Unable to load brokerage closes.", 503);
    return page;
  });

  const ids: string[] = [];
  for (const row of rows) {
    const externalId = (row as { external_id?: string | null }).external_id;
    if (externalId?.startsWith(HISTORY_EXTERNAL_PREFIX)) continue;
    const ticker = String((row as { ticker?: string }).ticker ?? "").toUpperCase();
    if (tickerAllow && !tickerAllow.has(ticker)) continue;
    if (tickerDeny.has(ticker)) continue;
    const id = (row as { id?: string }).id;
    if (id) ids.push(id);
  }
  if (!ids.length) return 0;

  let removed = 0;
  for (let index = 0; index < ids.length; index += DELETE_CHUNK) {
    const chunk = ids.slice(index, index + DELETE_CHUNK);
    const { error, count } = await supabase
      .from("positions")
      .delete({ count: "exact" })
      .in("id", chunk)
      .eq("firm_id", user.firmId)
      .eq("brokerage_account_id", brokerageAccountId)
      .eq("source", "snaptrade")
      .or(HOLDINGS_CLOSE_FILTER)
      .eq("status", "closed");
    if (error) {
      throw new BrokerageError(
        "Unable to replace averaged brokerage closes with fill history.",
        500,
      );
    }
    removed += count ?? chunk.length;
  }
  return removed;
}

export async function deleteStoredConnection(
  user: SessionUser,
  connection: StoredBrokerageConnection,
): Promise<void> {
  if (!user.firmId) return;
  const supabase = await brokerageDb();
  const accounts = (await listStoredAccounts(user, user.id)).filter(
    (account) => account.connectionId === connection.id,
  );
  for (const account of accounts) {
    const open = await listOpenSyncedPositions(user, account.id);
    for (const lot of open) {
      await closeSyncedPosition(user, lot, lot.entryPrice);
    }
    if (account.bookId) {
      await supabase
        .from("position_books")
        .update({ source: "manual" })
        .eq("id", account.bookId)
        .eq("owner_id", user.id);
    }
  }
  const { error } = await supabase
    .from("brokerage_connections")
    .delete()
    .eq("id", connection.id)
    .eq("user_id", user.id);
  if (error) {
    throw new BrokerageError("Unable to remove the brokerage connection.", 500);
  }
}

export async function loadPositionSource(
  user: SessionUser,
  positionId: string,
): Promise<"manual" | "snaptrade" | null> {
  if (!user.firmId) return null;
  const supabase = await brokerageDb();
  const { data, error } = await supabase
    .from("positions")
    .select("source")
    .eq("id", positionId)
    .eq("firm_id", user.firmId)
    .maybeSingle();
  if (error) throw new BrokerageError("Unable to verify the position source.", 503);
  const source = (data as { source?: string } | null)?.source;
  return source === "snaptrade" ? "snaptrade" : source === "manual" ? "manual" : null;
}

export async function bookIsBrokerageLinked(
  user: SessionUser,
  bookId: string,
): Promise<boolean> {
  if (!user.firmId || !bookId) return false;
  const supabase = await brokerageDb();
  const { data, error } = await supabase
    .from("brokerage_accounts")
    .select("id")
    .eq("firm_id", user.firmId)
    .eq("book_id", bookId)
    .maybeSingle();
  if (error) throw new BrokerageError("Unable to verify the brokerage link.", 503);
  return Boolean(data);
}

import type { SessionUser } from "@/lib/auth/session";
import { assemblePositionsSnapshot, emptyPositionsSnapshot } from "./assemble";
import {
  booksForOwner,
  decorateBooks,
  overlayBookPositions,
  positionsForBook,
  resolveBookId,
} from "./books";
import { loadPositionMarketContext } from "./market";
import { marketSymbolsForPositions } from "./coverage";
import {
  UNASSIGNED_OWNER_ID,
  buildOwnerList,
  canEditPositionBook,
  ownerKey,
  positionsForOwner,
  resolveOwnerId,
} from "./owners";
import { filterLotsForDeskView } from "./closed-window";
import { omitOwnerPersonalMetrics } from "./privacy";
import {
  ensureMainBook,
  listPositionOwners,
  listStoredBooks,
  listStoredPositions,
  getStoredAccountValue,
  resolvePersistenceMode,
} from "./store";
import { loadBrokerageSnapshot } from "@/lib/brokerage/sync";
import { EMPTY_BROKERAGE_SNAPSHOT } from "@/lib/brokerage/types";
import { ownerTradeEmailsEnabled } from "./trade-emails";
import type { PositionBook, PositionRecord, PositionsSnapshot } from "./types";

export async function buildPositionsSnapshot(options: {
  user: SessionUser;
  positions?: PositionRecord[];
  includeClosed?: boolean;
  includeHistory?: boolean;
  includeAllBooks?: boolean;
  ownerId?: string | null;
  bookId?: string | null;
  books?: Array<{
    id: string;
    ownerId: string;
    title: string;
    accountValue?: number | null;
    openCount?: number;
    positionCount?: number;
    source?: "manual" | "snaptrade";
    brokerageName?: string | null;
    sortOrder?: number;
  }>;
  accountValue?: number | null;
}): Promise<PositionsSnapshot> {
  const [stored, team] = await Promise.all([
    listStoredPositions(options.user),
    listPositionOwners(options.user),
  ]);
  const storePersistence = options.positions
    ? resolvePersistenceMode(options.user)
    : stored.persistence;

  if (storePersistence === "unavailable" && !options.positions) {
    return emptyPositionsSnapshot(
      "A live position blotter is not connected in this environment. Demo books are hidden outside demo mode.",
      { viewerId: options.user.id },
    );
  }

  const countSource = overlayBookPositions(
    stored.positions.length ? stored.positions : options.positions ?? [],
    options.bookId ?? undefined,
    options.positions,
  );
  const owners = buildOwnerList(team, countSource, options.user.id);
  const inferredOwner =
    options.ownerId ??
    (options.positions?.[0] ? ownerKey(options.positions[0].createdBy) : null);
  const ownerId = resolveOwnerId(inferredOwner, options.user.id, owners);

  if (ownerId === UNASSIGNED_OWNER_ID) {
    return emptyPositionsSnapshot(null, {
      persistence: storePersistence,
      usingFixtures: false,
      owners,
      ownerId,
      viewerId: options.user.id,
      canEdit: false,
      ownerLocked: false,
      books: [],
      bookId: "",
      brokerage: EMPTY_BROKERAGE_SNAPSHOT,
    });
  }

  const viewingOther = ownerId !== options.user.id;
  // Firm-wide reads already contain teammate lots. Reuse the same ordered
  // rows for counts and detail so a concurrent sync cannot split the two.
  const ownerLots = options.positions ?? positionsForOwner(stored.positions, ownerId);

  const storedBooks: Array<{
    id: string;
    ownerId: string;
    title: string;
    accountValue: number | null;
    source?: "manual" | "snaptrade";
    brokerageName?: string | null;
    sortOrder?: number;
  }> = options.books?.length
    ? options.books.map((book, index) => ({
        id: book.id,
        ownerId: book.ownerId,
        title: book.title,
        accountValue: book.accountValue ?? null,
        source: book.source,
        brokerageName: book.brokerageName,
        sortOrder: book.sortOrder ?? index,
      }))
    : await listStoredBooks(options.user, ownerId);

  if (!storedBooks.length && !options.books?.length && !options.includeAllBooks) {
    const main = await ensureMainBook(options.user, ownerId);
    if (main) storedBooks.push(main);
  }

  const scopedBooks = booksForOwner(storedBooks, ownerId);
  const ownerBooks = decorateBooks(
    scopedBooks.length ? scopedBooks : storedBooks,
    viewingOther && !options.positions ? ownerLots : countSource,
  );
  const bookId = resolveBookId(options.bookId, ownerBooks);

  const matchedBookLots = bookId
    ? positionsForBook(ownerLots, bookId)
    : ownerLots;
  const bookLots =
    options.includeAllBooks || (bookId && options.positions && matchedBookLots.length === 0)
      ? ownerLots
      : matchedBookLots;

  const includeClosed = options.includeClosed !== false;
  const includeHistory = options.includeHistory === true;
  // Demo trades describe a fixed sample period, not a rolling live account.
  const assembleLots = storePersistence === "fixtures" && includeClosed
    ? bookLots
    : filterLotsForDeskView(bookLots, { includePastClosed: includeClosed });
  const openLots = assembleLots.filter((row) => row.status === "open");

  const [market, brokerage, tradeEmails] = await Promise.all([
    loadPositionMarketContext(marketSymbolsForPositions(openLots), {
      includeBars: includeHistory,
    }),
    loadBrokerageSnapshot(options.user, ownerId).catch(() => EMPTY_BROKERAGE_SNAPSHOT),
    ownerTradeEmailsEnabled(options.user, ownerId),
  ]);
  const accountByBook = new Map(
    brokerage.connections.flatMap((connection) =>
      connection.accounts
        .filter((account) => account.bookId)
        .map((account) => [
          account.bookId as string,
          {
            brokerageName: connection.brokerageName,
            connectionStatus: connection.status,
            lastSyncAt: account.lastSyncAt ?? connection.lastSyncAt,
          },
        ] as const),
    ),
  );
  const activeBook = ownerBooks.find((book) => book.id === bookId) ?? null;
  const accountValueKind: PositionsSnapshot["accountValueKind"] =
    activeBook?.source === "snaptrade" ? "broker" : "manual";
  const accountValue =
    options.includeAllBooks
      ? null
      : options.accountValue !== undefined
      ? options.accountValue
      : activeBook?.accountValue ??
        (options.books?.length && bookId
          ? await getStoredAccountValue(options.user, bookId)
          : null);

  const books: PositionBook[] = ownerBooks.map((book) => {
    const linked = accountByBook.get(book.id);
    const next = {
      ...book,
      source: linked ? ("snaptrade" as const) : (book.source ?? "manual"),
      brokerageName: linked?.brokerageName ?? book.brokerageName ?? null,
      connectionStatus: linked?.connectionStatus ?? null,
      lastSyncAt: linked?.lastSyncAt ?? null,
    };
    return book.id === bookId
      ? { ...next, accountValue: accountValue ?? book.accountValue }
      : next;
  });

  const snapshot = assemblePositionsSnapshot({
    positions: assembleLots,
    quotes: market.quotes,
    closes: market.closes,
    asOf: market.asOf,
    persistence: storePersistence,
    usingFixtures: storePersistence === "fixtures",
    stale: market.stale,
    latencyCoverageLabel: market.latencyCoverageLabel,
    feedCoverage: market.feedCoverage,
    latencyClass: market.latencyClass,
    marketSession: market.marketSession,
    licenseWarning: market.licenseWarning,
    error: market.error,
    owners,
    ownerId,
    books: viewingOther
      ? books.map((book) => ({ ...book, fees: 0 }))
      : books,
    bookId,
    viewerId: options.user.id,
    tradeEmails,
    canEdit: canEditPositionBook(options.user, ownerId),
    ownerLocked: false,
    brokerage,
    accountValue,
    includeHistory,
    closedIncluded: includeClosed,
    accountValueKind,
  });
  return viewingOther ? omitOwnerPersonalMetrics(snapshot) : snapshot;
}

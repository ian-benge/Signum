import { fixturesEnabled } from "@/lib/api/http";
import type { SessionUser } from "@/lib/auth/session";
import {
  canCreateAdminClient,
  createAdminClient,
} from "@/lib/supabase/admin";
import {
  canCreateServerClient,
  createClient,
} from "@/lib/supabase/server";
import { UNASSIGNED_OWNER_ID } from "./owners";
import { PositionBookError } from "./books";

function usesFixtures(user: SessionUser): boolean {
  return fixturesEnabled() || user.isDemo;
}

const demoFlags = new Map<string, boolean>();

export function resetDemoTradeEmails(): void {
  demoFlags.clear();
}

export function demoOwnerTradeEmails(ownerId: string): boolean {
  return demoFlags.get(ownerId) === true;
}

export function setDemoOwnerTradeEmails(ownerId: string, enabled: boolean): void {
  demoFlags.set(ownerId, enabled);
}

function asEnabled(value: unknown): boolean {
  return value === true;
}

type FlagError = { code?: string; message?: string } | null;
type FlagRow = { position_trade_emails?: boolean | null } | null;

export function isMissingTradeEmailsColumn(error: FlagError): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /position_trade_emails/i.test(message)
  );
}

function failClosed(ownerId: string, error: FlagError): false {
  console.error("[positions] trade-emails lookup failed; not sending desk email", {
    ownerId,
    code: error?.code ?? "no-row",
    message: error?.message ?? "profile not found",
  });
  return false;
}

function readFlag(ownerId: string, data: FlagRow, error: FlagError): boolean {
  if (error || !data) return failClosed(ownerId, error);
  return asEnabled(data.position_trade_emails);
}

function persistedFlag(data: FlagRow, error: FlagError): boolean {
  if (isMissingTradeEmailsColumn(error)) {
    throw new PositionBookError(
      "Trade email preference is not available on this database.",
      503,
    );
  }
  if (error || data == null) {
    throw new PositionBookError(
      "Unable to update trade email preference.",
      500,
    );
  }
  return asEnabled(data.position_trade_emails);
}

export async function ownerTradeEmailsEnabled(
  user: SessionUser,
  ownerId: string,
): Promise<boolean> {
  if (!ownerId || ownerId === UNASSIGNED_OWNER_ID) return false;
  if (usesFixtures(user)) {
    return demoOwnerTradeEmails(ownerId);
  }
  try {
    if (canCreateAdminClient()) {
      const { data, error } = await createAdminClient()
        .from("profiles")
        .select("position_trade_emails")
        .eq("id", ownerId)
        .maybeSingle();
      return readFlag(ownerId, data, error);
    }
    if (!canCreateServerClient() || !user.firmId) return false;
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("position_trade_emails")
      .eq("id", ownerId)
      .maybeSingle();
    return readFlag(ownerId, data, error);
  } catch (error) {
    console.error("[positions] trade-emails lookup threw; not sending desk email", error);
    return false;
  }
}

export async function loadOwnerTradeEmailsById(
  ownerId: string | null | undefined,
): Promise<boolean> {
  if (!ownerId || ownerId === UNASSIGNED_OWNER_ID) return false;
  if (demoFlags.has(ownerId)) return demoOwnerTradeEmails(ownerId);
  if (!canCreateAdminClient()) return false;
  try {
    const { data, error } = await createAdminClient()
      .from("profiles")
      .select("position_trade_emails")
      .eq("id", ownerId)
      .maybeSingle();
    return readFlag(ownerId, data, error);
  } catch (error) {
    console.error("[positions] trade-emails lookup threw; not sending desk email", error);
    return false;
  }
}

export function canSetAccountTradeEmails(
  ownerId: string,
  viewerId: string,
  teamIds: Iterable<string>,
): boolean {
  if (!ownerId || ownerId === UNASSIGNED_OWNER_ID) return false;
  if (ownerId === viewerId) return true;
  for (const id of teamIds) {
    if (id === ownerId) return true;
  }
  return false;
}

export async function setOwnerTradeEmails(
  user: SessionUser,
  ownerId: string,
  enabled: boolean,
): Promise<boolean> {
  if (!ownerId || ownerId === UNASSIGNED_OWNER_ID) {
    throw new PositionBookError(
      "Unassigned books do not have trade email settings.",
      400,
    );
  }
  if (usesFixtures(user)) {
    setDemoOwnerTradeEmails(ownerId, enabled);
    return enabled;
  }
  if (canCreateAdminClient()) {
    const { data, error } = await createAdminClient()
      .from("profiles")
      .update({ position_trade_emails: enabled })
      .eq("id", ownerId)
      .select("position_trade_emails")
      .maybeSingle();
    return persistedFlag(data, error);
  }
  if (ownerId !== user.id) {
    throw new PositionBookError(
      "Updating another account's trade emails requires a connected service role.",
      503,
    );
  }
  if (!canCreateServerClient()) {
    throw new PositionBookError(
      "Position persistence is not connected in this environment.",
      503,
    );
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ position_trade_emails: enabled })
    .eq("id", user.id)
    .select("position_trade_emails")
    .maybeSingle();
  return persistedFlag(data, error);
}

export async function setViewerTradeEmails(
  user: SessionUser,
  enabled: boolean,
): Promise<boolean> {
  return setOwnerTradeEmails(user, user.id, enabled);
}

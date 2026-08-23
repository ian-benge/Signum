import { afterEach, describe, expect, it } from "vitest";
import { UNASSIGNED_OWNER_ID } from "./owners";
import {
  canSetAccountTradeEmails,
  demoOwnerTradeEmails,
  isMissingTradeEmailsColumn,
  resetDemoTradeEmails,
  setDemoOwnerTradeEmails,
  setOwnerTradeEmails,
  setViewerTradeEmails,
} from "./trade-emails";
import type { SessionUser } from "@/lib/auth/session";

afterEach(() => {
  resetDemoTradeEmails();
});

const demoUser: SessionUser = {
  id: "demo-member",
  email: "member@demo.local",
  displayName: "Demo Member",
  role: "member",
  firmId: "firm-1",
  isDemo: true,
};

describe("trade email preference", () => {
  it("defaults to not sending desk email", () => {
    expect(demoOwnerTradeEmails("demo-member")).toBe(false);
    expect(demoOwnerTradeEmails("demo-admin")).toBe(false);
  });

  it("detects a missing preference column so the toggle can fail closed", () => {
    expect(
      isMissingTradeEmailsColumn({
        code: "42703",
        message: "column profiles.position_trade_emails does not exist",
      }),
    ).toBe(true);
    expect(
      isMissingTradeEmailsColumn({
        code: "PGRST204",
        message: "Could not find the 'position_trade_emails' column of 'profiles' in the schema cache",
      }),
    ).toBe(true);
    expect(isMissingTradeEmailsColumn({ code: "42501", message: "forbidden" })).toBe(
      false,
    );
  });

  it("persists a demo opt-in on the member account without enabling others", async () => {
    setDemoOwnerTradeEmails("demo-admin", true);
    await setViewerTradeEmails(demoUser, true);
    expect(demoOwnerTradeEmails("demo-member")).toBe(true);
    expect(demoOwnerTradeEmails("demo-admin")).toBe(true);
    await setViewerTradeEmails(demoUser, false);
    expect(demoOwnerTradeEmails("demo-member")).toBe(false);
    expect(demoOwnerTradeEmails("demo-admin")).toBe(true);
  });

  it("lets a teammate mute trade emails on another desk account", async () => {
    expect(
      canSetAccountTradeEmails("demo-admin", "demo-member", [
        "demo-member",
        "demo-admin",
      ]),
    ).toBe(true);
    expect(
      canSetAccountTradeEmails(UNASSIGNED_OWNER_ID, "demo-member", [
        "demo-member",
      ]),
    ).toBe(false);
    expect(
      canSetAccountTradeEmails("stranger", "demo-member", ["demo-member"]),
    ).toBe(false);

    setDemoOwnerTradeEmails("demo-member", true);
    await setOwnerTradeEmails(demoUser, "demo-admin", true);
    expect(demoOwnerTradeEmails("demo-admin")).toBe(true);
    expect(demoOwnerTradeEmails("demo-member")).toBe(true);
    await setOwnerTradeEmails(demoUser, "demo-admin", false);
    expect(demoOwnerTradeEmails("demo-admin")).toBe(false);
    expect(demoOwnerTradeEmails("demo-member")).toBe(true);
  });
});

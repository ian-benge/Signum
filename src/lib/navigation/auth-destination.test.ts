import { describe, expect, it } from "vitest";
import {
  isAuthenticatedDestinationPath,
  sanitizeAuthenticatedDestination,
} from "./auth-destination";

describe("authenticated navigation destinations", () => {
  it("preserves scanner deep-link state", () => {
    expect(
      sanitizeAuthenticatedDestination("/scanner?ticker=NVDA&preset=x"),
    ).toBe("/scanner?ticker=NVDA&preset=x");
  });

  it("allows nested authenticated routes", () => {
    expect(sanitizeAuthenticatedDestination("/reports/rpt-123#sources")).toBe(
      "/reports/rpt-123#sources",
    );
    expect(isAuthenticatedDestinationPath("/reports/rpt-123")).toBe(true);
  });

  it.each([
    [null, "/dashboard"],
    ["https://evil.example/scanner", "/dashboard"],
    ["//evil.example/scanner", "/dashboard"],
    ["/scanner\\evil.example", "/dashboard"],
    ["/api/admin/users", "/dashboard"],
    ["/dashboard.evil", "/dashboard"],
  ])("rejects unsafe or non-application destination %s", (value, expected) => {
    expect(sanitizeAuthenticatedDestination(value)).toBe(expected);
  });
});

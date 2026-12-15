import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLatestLiveReport, getLiveReport } from "./live-reports";

const from = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from }),
}));
vi.mock("./run-on-demand", () => ({ resolveFirmId: () => "default" }));

const report = {
  id: "report-1",
  report_run_id: "run-1",
  edition: "midday",
  trading_date: "2026-08-10",
  title: "Midday brief",
  executive_summary: "Market update",
  status: "completed",
  published_at: "2026-08-10T16:30:00Z",
};

function query(data: unknown) {
  return {
    data,
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  };
}

describe("live report reads", () => {
  beforeEach(() => from.mockReset());

  it("fetches a single published headline for the firm without canonical JSON", async () => {
    const reports = query(report);
    from.mockReturnValue(reports);

    expect(await getLatestLiveReport("firm-1")).toMatchObject({
      id: "report-1",
      headlineSummary: "Market update",
      tickers: [],
    });
    expect(from).toHaveBeenCalledTimes(1);
    expect(reports.select.mock.calls[0]?.[0]).not.toContain("canonical_json");
    expect(reports.eq).toHaveBeenCalledWith("firm_id", "firm-1");
    expect(reports.in).toHaveBeenCalledWith("status", ["completed", "partial"]);
    expect(reports.order).toHaveBeenNthCalledWith(2, "published_at", {
      ascending: false,
      nullsFirst: false,
    });
    expect(reports.limit).toHaveBeenCalledWith(1);
  });

  it("reuses the run ID on report details and skips terminal stage reads", async () => {
    const runs = query({ id: "run-1", status: "partial", updated_at: report.published_at });
    const tables = {
      reports: query(report),
      report_runs: runs,
      report_sections: query([{ title: "Market", body_markdown: "Tape" }]),
      report_files: query([{ file_type: "pdf" }]),
    };
    from.mockImplementation((table: keyof typeof tables) => tables[table]);

    expect(await getLiveReport("report-1", "firm-1")).toMatchObject({
      pdfAvailable: true,
      job: { id: "run-1", status: "partial", stage: "partial" },
      sections: [{ title: "Market", body: "Tape" }],
    });
    expect(from).toHaveBeenCalledTimes(4);
    expect(runs.eq).toHaveBeenCalledWith("firm_id", "firm-1");
    expect(runs.eq).toHaveBeenCalledWith("id", "run-1");
  });
});

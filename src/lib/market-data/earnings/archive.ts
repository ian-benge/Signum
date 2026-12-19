import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { canCreateAdminClient, createAdminClient } from "@/lib/supabase/admin";
import { combineReports, type Report } from "./reports";

type Range = { ticker: string } | { from: string; to: string };
const table = "earnings_report_archive";
let writing = Promise.resolve();

// Local-live has no service role. Store only public results, outside the served directory.
export async function localArchive(
  directory: string,
  range: Range,
  incoming: Report[],
) {
  await mkdir(directory, { recursive: true });
  const months = (await readdir(directory)).filter(
    (name) =>
      /^\d{4}-\d\d\.json$/.test(name) &&
      ("ticker" in range ||
        (name.slice(0, 7) >= range.from.slice(0, 7) &&
          name.slice(0, 7) <= range.to.slice(0, 7))),
  );
  const archived: Report[] = [];
  const pending = new Set(
    incoming.map((r) => r.reportDate.slice(0, 7) + ".json"),
  );
  for (const month of new Set([...months, ...pending])) {
    const file = path.join(directory, month);
    const original = months.includes(month)
      ? await readFile(file, "utf8")
      : "[]";
    const rows = combineReports([
      ...JSON.parse(original),
      ...incoming.filter((r) => r.reportDate.startsWith(month.slice(0, 7))),
    ]);
    if (pending.has(month) && JSON.stringify(rows) !== original) {
      const temp = file + "." + crypto.randomUUID() + ".tmp";
      await writeFile(temp, JSON.stringify(rows));
      await rename(temp, file);
    }
    archived.push(
      ...rows.filter((r) =>
        "ticker" in range
          ? r.ticker === range.ticker
          : r.reportDate >= range.from && r.reportDate <= range.to,
      ),
    );
  }
  return archived;
}

export async function archiveReports(range: Range, reports: Report[]) {
  const incoming = combineReports(
    reports.filter(
      (row) => row.epsActual != null || row.reaction?.state === "closed",
    ),
  );
  try {
    if (canCreateAdminClient()) {
      const db = createAdminClient();
      const query = db.from(table).select("report");
      const { data, error } = await (
        "ticker" in range
          ? query.eq("ticker", range.ticker)
          : query.gte("report_date", range.from).lte("report_date", range.to)
      ).order("report_date", { ascending: false });
      if (error) throw error;
      const saved = (data ?? []).map((row) => row.report as Report);
      const combined = combineReports([...saved, ...incoming]);
      const known = new Map(saved.map((r) => [r.ticker + r.reportDate, r]));
      const changes = combined.filter((r) => {
        const old = known.get(r.ticker + r.reportDate);
        return (
          !old ||
          Object.entries(r).some(
            ([key, value]) =>
              JSON.stringify(value) !==
              JSON.stringify(old[key as keyof Report]),
          )
        );
      });
      if (changes.length) {
        const result = await db.from(table).upsert(
          changes.map((report) => ({
            ticker: report.ticker,
            report_date: report.reportDate,
            report,
          })),
        );
        if (result.error) throw result.error;
      }
      return combined;
    }
    if (process.env.NODE_ENV !== "production") {
      const task = writing.then(() =>
        localArchive(
          path.join(process.cwd(), ".signum", "earnings"),
          range,
          incoming,
        ),
      );
      writing = task.then(
        () => {},
        () => {},
      );
      return await task;
    }
  } catch {
    console.warn(
      "Earnings archive unavailable. Returning current provider results.",
    );
  }
  return incoming;
}

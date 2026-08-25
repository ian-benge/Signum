import { BRAND } from "@/lib/brand";
import {
  editionPdfSlug,
  type ReportEdition,
} from "@/lib/reports/editions";

/**
 * Canonical download / email attachment name.
 * Example: Signum_2026-08-10_Close_Postmarket.pdf
 */
export function reportPdfFilename(
  tradingDate: string,
  edition: ReportEdition | string,
): string {
  return `${BRAND.pdfFilenamePrefix}_${tradingDate}_${editionPdfSlug(edition)}.pdf`;
}

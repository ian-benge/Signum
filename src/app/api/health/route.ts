import { jsonOk } from "@/lib/api/http";
import { BRAND } from "@/lib/brand";

export async function GET() {
  return jsonOk({
    ok: true,
    service: BRAND.healthService,
    time: new Date().toISOString(),
  });
}

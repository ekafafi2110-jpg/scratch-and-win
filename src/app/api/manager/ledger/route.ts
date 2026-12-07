import { problem, query } from "@/lib/auth/http";
import { requireManager } from "@/lib/auth/server";
import { ledgerFilters, pageSize } from "@/lib/manager/report";
import { getLedger } from "@/lib/manager/server";

export function GET(request: Request) {
  return query(async () => {
    const { client } = await requireManager();
    const filters = ledgerFilters(new URL(request.url).searchParams);
    if (!filters.valid) problem(400, "invalid_date_range");
    const ledger = await getLedger(client, filters, (filters.page - 1) * pageSize, pageSize);
    return { filters, ledger };
  });
}

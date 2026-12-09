import { problem, query } from "@/lib/auth/http";
import { requireManager } from "@/lib/auth/server";
import { ledgerFilters, pageSize, validLedgerSnapshot } from "@/lib/manager/report";
import { getLedger } from "@/lib/manager/server";

export function GET(request: Request) {
  return query(async () => {
    const { client } = await requireManager();
    const params = new URL(request.url).searchParams;
    const filters = ledgerFilters(params);
    const asOf = params.get("asOf") || undefined;
    if (!filters.valid || !validLedgerSnapshot(asOf)) problem(400, "invalid_date_range");
    const ledger = await getLedger(client, filters, (filters.page - 1) * pageSize, pageSize, asOf);
    return { filters, ledger };
  });
}

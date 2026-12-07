import { ReceiptText } from "lucide-react";
import { LedgerWorkspace } from "@/components/manager/ledger-workspace";
import { PageHeading } from "@/components/manager/page-heading";
import { ledgerFilters, ledgerQuery, pageSize } from "@/lib/manager/report";
import { getCampaigns, getLedger, pageManager } from "@/lib/manager/server";

export const metadata = { title: "كشف حساب المنح والاستبدال" };

export default async function LedgerPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { client } = await pageManager();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") query.set(key, value);
  const filters = ledgerFilters(query);
  const initialQuery = (filters.valid ? ledgerQuery(filters) : query).toString();
  const [campaigns, ledger] = await Promise.all([
    getCampaigns(client),
    filters.valid ? getLedger(client, filters, (filters.page - 1) * pageSize, pageSize).catch(() => null) : null,
  ]);
  return (
    <>
      <PageHeading title="كشف حساب المنح والاستبدال" description="البطاقات الممنوحة والجوائز المستبدلة والفواتير المرتبطة بها" icon={ReceiptText} />
      <LedgerWorkspace key={initialQuery} campaigns={campaigns} initialFilters={filters} initialLedger={ledger} initialQuery={initialQuery} />
    </>
  );
}

import { shortCardNumber } from "@/lib/scratch-presentation";
import { tierNames } from "@/lib/manager/campaign";
import Link from "next/link";
import { ChevronDown, ReceiptText, Ticket } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { LedgerExport, LedgerFilters } from "@/components/manager/ledger-controls";
import { cardStates, displayDate, displayNumber, displayTime, money } from "@/lib/manager/presentation";
import { isExceptional, issueKindLabel, ledgerFilters, pageSize, type LedgerRow } from "@/lib/manager/report";
import { getCampaigns, getLedger, pageManager } from "@/lib/manager/server";

export const metadata = { title: "كشف حساب المنح والاستبدال" };

export default async function LedgerPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { client } = await pageManager();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") query.set(key, value);
  const filters = ledgerFilters(query);
  query.delete("page");
  const isGrant = filters.mode === "issues";
  const [campaigns, ledger] = await Promise.all([
    getCampaigns(client),
    filters.valid ? getLedger(client, filters, (filters.page - 1) * pageSize, pageSize) : null,
  ]);
  const exportQuery = new URLSearchParams(query);
  if (ledger) {
    exportQuery.set("asOf", ledger.asOf);
    exportQuery.set("period", "range");
    exportQuery.set("from", filters.from);
    exportQuery.set("to", filters.to);
  }
  const pages = ledger ? Math.max(1, Math.ceil(ledger.count / pageSize)) : 1;

  function href(change: Record<string, string>) {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(change)) params.set(key, value);
    return `/manager/ledger?${params}`;
  }

  return (
    <>
      <PageHeading title="كشف حساب المنح والاستبدال" description="البطاقات الممنوحة والجوائز المستبدلة والفواتير المرتبطة بها" icon={ReceiptText} />
      <nav className="segmented ledger-tabs" aria-label="نوع السجل">
        <Link href={href({ mode: "issues" })} aria-current={isGrant ? "page" : undefined}>سجل المنح</Link>
        <Link href={href({ mode: "redemptions" })} aria-current={!isGrant ? "page" : undefined}>سجل الاستبدال</Link>
      </nav>
      <div className="metric-grid ledger-metrics">
        {ledger && <>
          <article className="metric metric-rose"><Ticket aria-hidden="true" /><div>
            <span>{isGrant ? "البطاقات الممنوحة" : "الجوائز المستبدلة"}</span><strong>{displayNumber(ledger.count)}</strong>
          </div></article>
          <article className="metric metric-lavender"><ReceiptText aria-hidden="true" /><div>
            <span>{isGrant ? "مبالغ الفواتير المرتبطة بالمنح" : "إجمالي الخصم الفعلي للفترة"}</span>
            <strong>{money(ledger.amountFils)}</strong>
          </div></article>
        </>}
      </div>
      <section className="panel">
        <div className="table-tools">
          <LedgerFilters filters={filters} campaigns={campaigns} key={`filters:${query}`} />
          {ledger && <LedgerExport query={exportQuery.toString()} key={`export:${query}`} />}
        </div>
        {filters.valid && filters.period && <p className="panel-note">من <bdi>{displayDate(filters.from)}</bdi> إلى <bdi>{displayDate(filters.to)}</bdi></p>}
        {!filters.valid && <p className="notice notice-error" role="alert">تحقّق من الفترة والفلاتر المختارة.</p>}
        {ledger && ledger.rows.length === 0 && <p className="empty-state">لا توجد سجلات في النتائج الحالية.</p>}
        {ledger && ledger.rows.length > 0 && <>
          <LedgerTable rows={ledger.rows} isGrant={isGrant} />
          <LedgerStatement rows={ledger.rows} isGrant={isGrant} />
        </>}
        {pages > 1 && <nav className="pager" aria-label="صفحات كشف الحساب">
          {filters.page > 1 && <Link className="button button-quiet" href={href({ page: String(Math.min(pages, filters.page - 1)) })}>السابق</Link>}
          <span>{filters.page} من {pages}</span>
          {filters.page < pages && <Link className="button button-quiet" href={href({ page: String(filters.page + 1) })}>التالي</Link>}
        </nav>}
      </section>
    </>
  );
}

function LedgerTable({ rows, isGrant }: { rows: LedgerRow[]; isGrant: boolean }) {
  return (
    <div className="table-wrap ledger-desktop" role="region" aria-label="جدول الكشف">
      <table className="data-table ledger-table" role="table">
        <thead role="rowgroup"><tr role="row"><th role="columnheader">رقم البطاقة</th><th role="columnheader">رقم الفاتورة</th><th role="columnheader">{isGrant ? "المبلغ" : "الخصم الفعلي"}</th>
          <th role="columnheader">الموظف</th><th role="columnheader">حالة البطاقة</th></tr></thead>
        <tbody role="rowgroup">
          {rows.map(row => (
            <tr key={row.id} role="row">
              <th scope="row" role="rowheader"><span className="mobile-cell-label" aria-hidden="true">رقم البطاقة</span><details className="ledger-details ledger-record"><summary aria-label={`تفاصيل البطاقة ${shortCardNumber(row.id)}`}><bdi title={row.id}>{shortCardNumber(row.id)}</bdi><span className="record-hint">التفاصيل</span></summary><LedgerDetails row={row} /></details>
                <span className="ledger-campaign">{row.campaign_name}</span>
                {isExceptional(row.issue_kind) && <span className="badge badge-exceptional">{row.issue_kind === "legacy_exceptional" ? "استثنائي قديم" : "استثنائي"}</span>}
              </th>
              <td role="cell"><span className="mobile-cell-label" aria-hidden="true">رقم الفاتورة</span><bdi>{(isGrant ? row.issue_receipt : row.redeem_receipt) ?? "—"}</bdi></td>
              <td role="cell"><span className="mobile-cell-label" aria-hidden="true">{isGrant ? "المبلغ" : "الخصم الفعلي"}</span>{money(isGrant ? row.issue_amount_fils : row.applied_amount_fils)}</td>
              <td role="cell" className="record-employee"><span className="mobile-cell-label" aria-hidden="true">الموظف</span>{(isGrant ? row.issuer : row.redeemer) ?? "—"}</td>
              <td role="cell" className="record-status"><span className={`badge badge-${row.status}`}>{row.original_status === "cancelled" ? "ملغاة" : cardStates[row.status]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LedgerStatement({ rows, isGrant }: { rows: LedgerRow[]; isGrant: boolean }) {
  return (
    <ul className="ledger-statement" aria-label="سجلات كشف الحساب">
      {rows.map(row => {
        const receipt = (isGrant ? row.issue_receipt : row.redeem_receipt) ?? "—";
        const card = shortCardNumber(row.id);
        return (
          <li key={row.id}>
            <details className="ledger-details">
              <summary>
                <span className="ledger-statement-main">
                  <span>فاتورة <bdi>{receipt}</bdi></span>
                  <span className={`badge badge-${row.status}`}>{row.original_status === "cancelled" ? "ملغاة" : cardStates[row.status]}</span>
                </span>
                <span className="ledger-statement-meta">
                  <span>بطاقة <bdi title={row.id}>{card}</bdi></span>
                  <span>الخصم الفعلي <bdi>{money(row.redeemed_at ? row.applied_amount_fils : null)}</bdi></span>
                </span>
                <ChevronDown className="ledger-statement-chevron" size={16} aria-hidden="true" />
              </summary>
              <LedgerDetails row={row} />
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function LedgerDetails({ row }: { row: LedgerRow }) {
  return <dl>
    <dt>رقم البطاقة الكامل</dt><dd><bdi>{row.id}</bdi></dd>
    <dt>الحملة</dt><dd>{row.campaign_name}</dd>
    {row.original_status === "cancelled" && <><dt>حالة الإغلاق</dt><dd>ملغاة</dd></>}
    <dt>نوع الإصدار</dt><dd>{issueKindLabel(row.issue_kind)}</dd>
    {row.tier && <><dt>فئة البطاقة</dt><dd>{tierNames[row.tier]}</dd></>}
    {row.purchased_on && <><dt>تاريخ الشراء (عمّان)</dt><dd><bdi>{displayDate(row.purchased_on)}</bdi></dd></>}
    {row.purchased_at && <><dt>وقت الشراء (عمّان)</dt><dd dir="ltr">{displayTime(row.purchased_at)}</dd></>}
    <dt>فاتورة الإصدار</dt><dd><bdi>{row.issue_receipt}</bdi> · {money(row.issue_amount_fils)}</dd>
    <dt>موظف الإصدار</dt><dd>{row.issuer}</dd>
    <dt>وقت الإصدار</dt><dd><bdi dir="ltr">{displayTime(row.issued_at)}</bdi></dd>
    {row.prize_name && <><dt>الجائزة</dt><dd>{row.prize_name}</dd></>}
    {row.redeemed_at && <>
      <dt>فاتورة الاستبدال</dt><dd><bdi>{row.redeem_receipt ?? "—"}</bdi> · {money(row.purchase_net_fils)}</dd>
      <dt>موظف الاستبدال</dt><dd>{row.redeemer ?? "—"}</dd>
      <dt>وقت الاستبدال</dt><dd><bdi dir="ltr">{displayTime(row.redeemed_at)}</bdi></dd>
      <dt>المبلغ المؤهل</dt><dd>{money(row.eligible_amount_fils)}</dd>
      <dt>الخصم الفعلي</dt><dd>{money(row.applied_amount_fils)}</dd>
    </>}
  </dl>;
}

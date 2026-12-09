"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { ChevronDown, ReceiptText, Ticket } from "lucide-react";
import { LedgerExport, LedgerFilters } from "./ledger-controls";
import { tierNames } from "@/lib/manager/campaign";
import { cardStates, displayDate, displayNumber, displayTime, money } from "@/lib/manager/presentation";
import { isExceptional, issueKindLabel, ledgerFilters, ledgerQuery, pageSize, type Ledger, type LedgerRow } from "@/lib/manager/report";
import { shortCardNumber } from "@/lib/scratch-presentation";

type Filters = ReturnType<typeof ledgerFilters>;
type ReadyView = { state: "ready"; filters: Filters; ledger: Ledger; loadedThrough: number; more?: "loading" | "failed" };
type View = ReadyView | { filters: Filters; state: "invalid" | "loading" | "failed" };

function ledgerURL(params: URLSearchParams) {
  return `/manager/ledger?${params}`;
}

export function LedgerWorkspace({ campaigns, initialFilters, initialLedger, initialQuery }: {
  campaigns: { id: string; name: string }[];
  initialFilters: Filters;
  initialLedger: Ledger | null;
  initialQuery: string;
}) {
  const [view, setView] = useState<View>(() => initialLedger
    ? { filters: initialFilters, state: "ready", ledger: initialLedger, loadedThrough: initialFilters.page }
    : { filters: initialFilters, state: initialFilters.valid ? "failed" : "invalid" });
  const [formVersion, setFormVersion] = useState(0);
  const [activeQuery, setActiveQuery] = useState(initialQuery);
  const activeKey = useRef(initialQuery);
  const pending = useRef<AbortController | null>(null);
  const { filters } = view;
  const isGrant = filters.mode === "issues";
  const ledger = view.state === "ready" ? view.ledger : null;
  const hasMore = view.state === "ready" && view.loadedThrough * pageSize < view.ledger.count;

  const load = useCallback((params: URLSearchParams, push = true, retry = false) => {
    const next = ledgerFilters(params);
    // A malformed range must not become valid merely by normalizing its URL.
    const query = next.valid ? ledgerQuery(next) : params;
    const key = query.toString();
    if (!retry && key === activeKey.current) return;
    activeKey.current = key;
    setActiveQuery(key);
    pending.current?.abort();
    pending.current = null;

    if (push) window.history.pushState(null, "", ledgerURL(query));
    if (!next.valid) {
      setView({ state: "invalid", filters: next });
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setView({ state: "loading", filters: next });
    void (async () => {
      try {
        const response = await fetch(`/api/manager/ledger?${query}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Ledger request failed");
        const result: { filters: Filters; ledger: Ledger } = await response.json();
        if (pending.current === controller) setView({ ...result, state: "ready", loadedThrough: result.filters.page });
      } catch {
        if (!controller.signal.aborted && pending.current === controller) setView({ state: "failed", filters: next });
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    })();
  }, []);

  async function loadMore() {
    if (view.state !== "ready" || !hasMore || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const nextPage = view.loadedThrough + 1;
    // Keep the same date bounds and ledger timestamp across every appended batch.
    const query = ledgerQuery({ ...view.filters, page: nextPage, period: true });
    query.set("asOf", view.ledger.asOf);
    setView({ ...view, more: "loading" });

    try {
      const response = await fetch(`/api/manager/ledger?${query}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Ledger request failed");
      const { ledger: next }: { ledger: Ledger } = await response.json();
      if (pending.current !== controller) return;
      if (next.asOf !== view.ledger.asOf || next.count !== view.ledger.count) throw new Error("Ledger snapshot changed");
      const known = new Set(view.ledger.rows.map(row => row.id));
      const additions = next.rows.filter(row => !known.has(row.id));
      setView({
        ...view, loadedThrough: nextPage, more: undefined,
        ledger: { ...view.ledger, rows: [...view.ledger.rows, ...additions] },
      });
    } catch {
      if (!controller.signal.aborted && pending.current === controller) setView({ ...view, more: "failed" });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  useEffect(() => {
    function restore() {
      setFormVersion(version => version + 1);
      load(new URLSearchParams(window.location.search), false);
    }
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      pending.current?.abort();
    };
  }, [load]);

  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    load(new URL(event.currentTarget.href).searchParams);
  }

  function href(mode: Filters["mode"]) {
    const query = new URLSearchParams(activeQuery);
    query.set("mode", mode);
    query.delete("page");
    return ledgerURL(query);
  }

  const exportQuery = ledger && ledgerQuery({ ...filters, page: 1, period: true });
  if (exportQuery && ledger) exportQuery.set("asOf", ledger.asOf);

  return (
    <>
      <div className="panel ledger-filter-panel">
        <LedgerFilters key={formVersion} filters={filters} campaigns={campaigns} onApply={load} />
      </div>
      <nav className="segmented ledger-tabs" aria-label="نوع السجل">
        <Link href={href("issues")} onClick={navigate} prefetch={false} aria-current={isGrant ? "page" : undefined}>سجل المنح</Link>
        <Link href={href("redemptions")} onClick={navigate} prefetch={false} aria-current={isGrant ? undefined : "page"}>سجل الاستبدال</Link>
      </nav>
      {view.state === "loading" && <p className="panel ledger-message" role="status">جارٍ تحميل السجل…</p>}
      <div aria-busy={view.state === "loading"}>
        {view.state === "failed" && <div className="panel ledger-message">
          <p role="alert">تعذّر تحميل السجل. تحقق من الاتصال وحاول مرة أخرى.</p>
          <button type="button" className="button button-quiet" onClick={() => load(ledgerQuery(filters), false, true)}>إعادة المحاولة</button>
        </div>}
        {view.state === "invalid" && <p className="notice notice-error" role="alert">تحقّق من الفترة والفلاتر المختارة.</p>}
        {ledger && <>
          <div className="metric-grid ledger-metrics">
            <article className="metric metric-rose"><Ticket aria-hidden="true" /><div>
              <span>{isGrant ? "البطاقات الممنوحة" : "الجوائز المستبدلة"}</span><strong>{displayNumber(ledger.count)}</strong>
            </div></article>
            <article className="metric metric-lavender"><ReceiptText aria-hidden="true" /><div>
              <span>{isGrant ? "مبالغ الفواتير المرتبطة بالمنح" : "إجمالي الخصم الفعلي للفترة"}</span>
              <strong>{money(ledger.amountFils)}</strong>
            </div></article>
          </div>
          <section className="panel">
            <div className="table-tools">
              {filters.period && <p className="panel-note">من <bdi>{displayDate(filters.from)}</bdi> إلى <bdi>{displayDate(filters.to)}</bdi></p>}
              {exportQuery && <LedgerExport query={exportQuery.toString()} key={exportQuery.toString()} />}
            </div>
            {ledger.rows.length === 0 && <p className="empty-state">لا توجد سجلات في النتائج الحالية.</p>}
            {ledger.rows.length > 0 && <>
              <LedgerTable rows={ledger.rows} isGrant={isGrant} />
              <LedgerStatement rows={ledger.rows} isGrant={isGrant} />
            </>}
            {view.state === "ready" && ledger.rows.length > 0 && <div className="pager">
              <span className="panel-note" role="status">المعروض {displayNumber(ledger.rows.length)} من {displayNumber(ledger.count)}</span>
              {hasMore && <button type="button" className="button button-outline" aria-disabled={view.more === "loading"}
                onClick={() => { void loadMore(); }}>
                {view.more === "loading" ? "جارٍ تحميل الدفعة التالية…" : `تحميل الـ${pageSize} التالية`}
              </button>}
              {view.more === "failed" && <p className="notice notice-error" role="alert">تعذّر تحميل الدفعة التالية. حاول مرة ثانية.</p>}
            </div>}
          </section>
        </>}
      </div>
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

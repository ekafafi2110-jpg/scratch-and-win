"use client";

import { useId, useRef, useState } from "react";
import { Download, Search, SlidersHorizontal } from "lucide-react";
import { issueClasses, ledgerStatuses, type ledgerFilters } from "@/lib/manager/report";
import { managerResponse, messageOf } from "./request";

export function LedgerFilters({ filters, campaigns, onApply }: {
  filters: ReturnType<typeof ledgerFilters>;
  campaigns: { id: string; name: string }[];
  onApply: (params: URLSearchParams) => void;
}) {
  const [period, setPeriod] = useState(filters.period);
  const [expanded, setExpanded] = useState(!filters.valid);
  const advancedId = useId();
  const advancedCount = Number(Boolean(filters.status)) + Number(Boolean(filters.issueClass)) + Number(period);
  const form = useRef<HTMLFormElement>(null);
  function apply(range = period) {
    if (!form.current) return;
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(form.current)) if (typeof value === "string") query.set(key, value);
    query.set("period", range ? "range" : "today");
    if (range && !period) {
      query.set("from", filters.from);
      query.set("to", filters.to);
    }
    onApply(query);
  }

  return (
    <form ref={form} action="/manager/ledger" className="ledger-filters" onSubmit={event => {
      event.preventDefault();
      apply();
    }} onChange={event => {
      if (event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLInputElement && event.target.type === "date")) apply();
    }}>
      <input type="hidden" name="mode" value={filters.mode} />
      <div className="ledger-scope">
        <label>الحملة <select name="campaign" className="field" defaultValue={filters.campaign ?? ""}>
          <option value="">الكل</option>
          {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
        </select></label>
        <button type="button" className="button button-quiet ledger-filter-toggle"
          aria-expanded={expanded} aria-controls={advancedId} onClick={() => setExpanded(open => !open)}>
          <SlidersHorizontal size={18} aria-hidden="true" /> فلترة
          {advancedCount > 0 && <span className="ledger-filter-count">
            <span className="sr-only">عدد الفلاتر المطبّقة: </span><bdi>{advancedCount}</bdi>
          </span>}
        </button>
      </div>
      <div id={advancedId} className="ledger-advanced" hidden={!expanded} onInvalidCapture={() => setExpanded(true)}>
        <div className="ledger-advanced-fields">
          <label>حالة البطاقة <select name="status" className="field" defaultValue={filters.status ?? ""}>
            <option value="">الكل</option>
            {Object.entries(ledgerStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>نوع الإصدار <select name="issue" className="field" defaultValue={filters.issueClass ?? ""}>
            <option value="">الكل</option>
            {Object.entries(issueClasses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
        </div>
        <div className="segmented period-tabs" role="group" aria-label="الفترة">
          <button type="button" aria-pressed={!period} onClick={() => { if (period) { setPeriod(false); apply(false); } }}>اليوم</button>
          <button type="button" aria-pressed={period} onClick={() => { if (!period) { setPeriod(true); apply(true); } }}>تحديد فترة</button>
        </div>
        <input type="hidden" name="period" value={period ? "range" : "today"} />
        {period && <div className="date-fields">
          <label>من <input type="date" lang="en-GB" name="from" className="field" defaultValue={filters.from} required /></label>
          <label>إلى <input type="date" lang="en-GB" name="to" className="field" defaultValue={filters.to} required /></label>
        </div>}
      </div>
      <label className="search-control"><span className="sr-only">ابحث برقم البطاقة أو الفاتورة أو اسم الموظف</span>
        <Search size={19} aria-hidden="true" />
        <input className="field" type="search" name="q" defaultValue={filters.search}
          placeholder="رقم البطاقة أو الفاتورة أو اسم الموظف" maxLength={128} />
      </label>
      <button className="button button-primary">بحث</button>
    </form>
  );
}

export function LedgerExport({ query }: { query: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/manager/ledger/export?${query}`);
      if (!response.ok) await managerResponse(response);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "scratch-ledger.xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(messageOf(cause));
    } finally { setBusy(false); }
  }

  return <div className="export-control">
    <button type="button" className="button button-quiet" disabled={busy} onClick={download}>
      <Download size={18} aria-hidden="true" /> {busy ? "جارٍ إعداد الملف…" : "تصدير إلى Excel"}
    </button>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
  </div>;
}

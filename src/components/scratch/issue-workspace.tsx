"use client";

import { useRef, useState, type FormEvent } from "react";
import { Coins, ReceiptText } from "lucide-react";
import { amountFils, scratchMessage } from "@/lib/scratch-presentation";
import { QrImage, QrMark } from "./visuals";
import { scratchRequest } from "./request";

type IssueResult = { status?: string; error?: string; qr_data_url?: string };

export function IssueWorkspace() {
  const [number, setNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [notice, setNotice] = useState("");
  const [qr, setQr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const receipt = useRef<HTMLInputElement>(null);

  async function issue(recoverOnly: boolean) {
    if (locked.current) return;
    const netAmountFils = amountFils(amount);
    if (netAmountFils === null || !number.trim()) {
      setNotice(scratchMessage("invalid_input"));
      return;
    }
    const body = { receiptNumber: number, netAmountFils, recoverOnly };
    locked.current = true;
    setBusy(true);
    setNotice("");
    try {
      let result = await scratchRequest<IssueResult>("/issue", body);
      if (result.error === "browser_required") result = await scratchRequest<IssueResult>("/issue", body);
      if (result.status === "issued" && result.qr_data_url) {
        setQr(result.qr_data_url);
      } else {
        setQr(undefined);
        setNotice(scratchMessage(result.error ?? result.status ?? ""));
      }
    } catch {
      setNotice(scratchMessage(""));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    void issue(submitter?.getAttribute("value") === "recover");
  }

  function newInvoice() {
    setQr(undefined);
    setNumber("");
    setAmount("");
    requestAnimationFrame(() => receipt.current?.focus());
  }

  if (qr) return (
    <section className="promotion-panel promotion-result" aria-live="polite">
      <h2>بطاقة الربح جاهزة</h2>
      <p>اعرض الرمز للعميل ليَمسحه بهاتفه.</p>
      <QrImage src={qr} label="رمز فتح بطاقة العميل" />
      <button className="button promotion-primary" onClick={() => setQr(undefined)}>إخفاء الرمز</button>
      <button className="button button-quiet" onClick={newInvoice}>فاتورة أخرى</button>
    </section>
  );

  return (
    <form className="promotion-form" onSubmit={submit} autoComplete="off">
      <fieldset className="promotion-panel promotion-fields" disabled={busy}>
        <label><span><ReceiptText size={19} aria-hidden="true" /> رقم الفاتورة</span>
          <input className="field" ref={receipt} required maxLength={128} value={number}
            onChange={event => setNumber(event.target.value)} placeholder="أدخل رقم الفاتورة" />
        </label>
        <label><span><Coins size={19} aria-hidden="true" /> صافي مبلغ الفاتورة (دينار)</span>
          <input className="field" required inputMode="decimal" maxLength={16} value={amount}
            onChange={event => setAmount(event.target.value)} placeholder="أدخل صافي المبلغ" />
        </label>
      </fieldset>
      <button className="button promotion-primary" type="submit" disabled={busy}><QrMark />
        {busy ? "جارٍ تجهيز الرمز…" : "إصدار بطاقة ربح"}
      </button>
      <button className="button button-outline" type="submit" value="recover" disabled={busy}>إعادة عرض رمز سابق</button>
      {notice && <p className="notice notice-error" role="alert">{notice}</p>}
    </form>
  );
}

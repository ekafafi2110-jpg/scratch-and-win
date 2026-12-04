"use client";

import { useRef, useState, type FormEvent } from "react";
import { Coins, MessageCircle, ReceiptText } from "lucide-react";
import { amountFils, scratchMessage, whatsappCardLink } from "@/lib/scratch-presentation";
import { QrImage, QrMark } from "./visuals";
import { scratchRequest } from "./request";

type IssueResult = { status?: string; error?: string; qr_data_url?: string; open_url?: string; historical?: boolean };

export function IssueWorkspace({ previous = false }: { previous?: boolean }) {
  const [number, setNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [purchaseLocal, setPurchaseLocal] = useState("");
  const [verifiedReceipt, setVerifiedReceipt] = useState(false);
  const [notice, setNotice] = useState("");
  const [card, setCard] = useState<{ qr: string; openUrl?: string }>();
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState(false);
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
    const body = previous
      ? { receiptNumber: number, netAmountFils, purchaseLocal, verifiedReceipt }
      : { receiptNumber: number, netAmountFils, recoverOnly };
    const path = previous ? "/previous-issue" : "/issue";
    locked.current = true;
    setBusy(true);
    setNotice("");
    try {
      let result = await scratchRequest<IssueResult>(path, body);
      if (result.error === "browser_required") result = await scratchRequest<IssueResult>(path, body);
      if (result.status === "issued" && result.qr_data_url) {
        setCard({ qr: result.qr_data_url, openUrl: result.open_url });
      } else {
        setCard(undefined);
        setNotice(scratchMessage(result.historical ? "historical_entitlement" : result.error ?? result.status ?? ""));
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

  function clearCard() {
    setCard(undefined);
    setPhone("");
    setPhoneError(false);
  }

  function shareCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!card?.openUrl) return;
    const link = whatsappCardLink(phone, card.openUrl);
    if (!link) {
      setPhoneError(true);
      return;
    }
    window.open(link, "_blank", "noopener,noreferrer");
  }

  function newInvoice() {
    clearCard();
    setNumber("");
    setAmount("");
    setPurchaseLocal("");
    setVerifiedReceipt(false);
    requestAnimationFrame(() => receipt.current?.focus());
  }

  if (card) return (
    <section className="promotion-panel promotion-result" aria-live="polite">
      <h2>بطاقة الربح جاهزة</h2>
      <p>اعرض الرمز للعميل ليَمسحه بهاتفه.</p>
      <QrImage src={card.qr} label="رمز فتح بطاقة العميل" />
      {card.openUrl && (
        <form className="promotion-fields" onSubmit={shareCard} autoComplete="off">
          <label htmlFor="customer-whatsapp">رقم هاتف العميل (اختياري)</label>
          <div className="currency-field" dir="ltr">
            <span id="customer-whatsapp-prefix">+962</span>
            <input id="customer-whatsapp" className="field" type="tel" maxLength={24}
              value={phone} aria-invalid={phoneError}
              aria-describedby={phoneError ? "customer-whatsapp-prefix customer-whatsapp-error" : "customer-whatsapp-prefix"}
              onChange={event => { setPhone(event.target.value); setPhoneError(false); }} />
          </div>
          {phoneError && <p className="notice notice-error" id="customer-whatsapp-error" role="alert">أدخل رقم جوال أردنيًا صحيحًا.</p>}
          <button className="button button-outline" type="submit" disabled={!phone.trim()}>
            <MessageCircle size={19} aria-hidden="true" /> إرسال عبر واتساب
          </button>
        </form>
      )}
      <button className="button promotion-primary" onClick={clearCard}>إخفاء الرمز</button>
      <button className="button button-quiet" onClick={newInvoice}>فاتورة أخرى</button>
    </section>
  );

  return (
    <form className="promotion-form" onSubmit={submit} autoComplete="off">
      <fieldset className="promotion-panel promotion-fields" disabled={busy}>
        <label><span><ReceiptText size={19} aria-hidden="true" /> رقم الفاتورة</span>
          <input className="field" ref={receipt} required maxLength={128} value={number}
            onChange={event => { setNumber(event.target.value); setVerifiedReceipt(false); }} placeholder="أدخل رقم الفاتورة" />
        </label>
        <label><span><Coins size={19} aria-hidden="true" /> صافي مبلغ الفاتورة (دينار)</span>
          <input className="field" required inputMode="decimal" maxLength={16} value={amount}
            onChange={event => { setAmount(event.target.value); setVerifiedReceipt(false); }} placeholder="أدخل صافي المبلغ" />
        </label>
        {previous && <>
          <label>تاريخ ووقت الشراء (بتوقيت عمّان)
            <input className="field" type="datetime-local" step={1} lang="en-GB" required value={purchaseLocal}
              onChange={event => { setPurchaseLocal(event.target.value); setVerifiedReceipt(false); }} />
          </label>
          <label className="check">
            <input type="checkbox" required checked={verifiedReceipt} onChange={event => setVerifiedReceipt(event.target.checked)} />
            تحققت من رقم الفاتورة ووقتها وصافي المبلغ في الفاتورة الأصلية أو نقطة البيع.
          </label>
        </>}
      </fieldset>
      <button className="button promotion-primary" type="submit" disabled={busy}><QrMark />
        {busy ? "جارٍ تجهيز الرمز…" : previous ? "إصدار عن فاتورة سابقة" : "إصدار بطاقة ربح"}
      </button>
      {!previous && <button className="button button-outline" type="submit" value="recover" disabled={busy}>إعادة عرض رمز سابق</button>}
      {notice && <p className="notice notice-error" role="alert">{notice}</p>}
    </form>
  );
}

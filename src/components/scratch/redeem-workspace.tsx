"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { ScanLine, ShieldCheck } from "lucide-react";
import { displayTime, money } from "@/lib/manager/presentation";
import { amountFils, couponToken, prizeValue, scratchMessage, type PrizeDetails } from "@/lib/scratch-presentation";
import { CameraScanner } from "./camera-scanner";
import { scratchRequest } from "./request";
import { PrizeImage } from "./visuals";

type Quote = PrizeDetails & { redeem_expires_at: string };
type Redemption = Partial<Quote> & {
  status?: string; error?: string;
  applied_amount_fils?: number | null; net_paid_fils?: number | null;
};
type Checkout = { receiptNumber: string; eligibleAmountFils?: number; purchaseNetFils?: number };

function isQuote(result: Redemption): result is Redemption & Quote {
  return result.status === "redeemable" && typeof result.name === "string" && typeof result.redeem_expires_at === "string"
    && (result.kind === "free_item" || result.kind === "voucher" || result.kind === "percentage_discount");
}

export function RedeemWorkspace() {
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [completed, setCompleted] = useState<Redemption>();
  const [amounts, setAmounts] = useState<{ discount: number; paid: number }>();
  const [notice, setNotice] = useState("");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const couponField = useRef<HTMLInputElement>(null);

  const request = useCallback(async (codeToken: string, action: "quote" | "confirm", checkout?: Checkout) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice("");
    setCamera(false);
    if (!checkout) setAmounts(undefined);
    try {
      const result = await scratchRequest<Redemption>("/redeem", { token: codeToken, action, ...checkout });
      if (isQuote(result)) {
        setToken(codeToken);
        setQuote(result);
        const discount = result.applied_amount_fils;
        const paid = result.net_paid_fils;
        if (checkout && typeof discount === "number" && typeof paid === "number") {
          setAmounts({ discount, paid });
        }
      } else if (result.status === "redeemed") {
        setQuote(undefined);
        setToken("");
        setCode("");
        setCompleted(result);
      } else {
        const status = result.error ?? result.status ?? "";
        if (["expired", "cancelled", "already_redeemed", "not_found", "permission_denied", "authentication_required", "account_unavailable"].includes(status)) {
          setQuote(undefined);
          setToken("");
        }
        setNotice(scratchMessage(status));
      }
    } catch {
      setNotice(scratchMessage(""));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);

  const scan = useCallback((scanned: string) => {
    setCode("");
    void request(scanned, "quote");
  }, [request]);

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = couponToken(code);
    if (!normalized) {
      setNotice("تحقق من رقم الكوبون كما يظهر على شاشة الجائزة.");
      return;
    }
    void request(normalized, "quote");
  }

  function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote) return;
    const form = new FormData(event.currentTarget);
    const receiptNumber = String(form.get("receipt") ?? "").trim();
    if (!receiptNumber) {
      setNotice(scratchMessage("receipt_required"));
      return;
    }
    if (quote.kind === "free_item") {
      void request(token, "confirm", { receiptNumber });
      return;
    }
    const eligibleAmountFils = amountFils(String(form.get("eligible") ?? ""));
    const purchase = String(form.get("purchase") ?? "").trim();
    const purchaseNetFils = purchase ? amountFils(purchase) : eligibleAmountFils;
    if (eligibleAmountFils === null || purchaseNetFils === null || eligibleAmountFils > purchaseNetFils) {
      setNotice("أدخل مبالغ صحيحة. لا يمكن أن يتجاوز المبلغ المؤهل صافي السلة.");
      return;
    }
    void request(token, amounts ? "confirm" : "quote", { receiptNumber, eligibleAmountFils, purchaseNetFils });
  }

  function reset() {
    setQuote(undefined);
    setToken("");
    setCode("");
    setCompleted(undefined);
    setAmounts(undefined);
    setNotice("");
    requestAnimationFrame(() => couponField.current?.focus());
  }

  return (
    <div className="promotion-form">
      {!quote && !completed && <>
        {camera ? <CameraScanner onScan={scan} onClose={() => {
          setCamera(false);
          requestAnimationFrame(() => couponField.current?.focus());
        }} /> : (
          <button type="button" className="button promotion-scan" disabled={busy} onClick={() => {
            setNotice("");
            setCamera(true);
          }}><ScanLine aria-hidden="true" size={42} /> امسح رمز الاستبدال</button>
        )}
        <form className="promotion-panel promotion-fields" onSubmit={verify} autoComplete="off">
          <label>رقم الكوبون
            <input className="field" dir="ltr" ref={couponField} required maxLength={128} autoCapitalize="off"
              spellCheck={false} value={code} onChange={event => setCode(event.target.value)}
              placeholder="أدخل رقم الكوبون" disabled={busy} />
          </label>
          <button className="button button-outline" disabled={busy}>{busy ? "جارٍ التحقق…" : "تحقق من الكوبون"}</button>
        </form>
      </>}
      {quote && (
        <form className="promotion-form" onSubmit={checkout} onChange={() => setAmounts(undefined)} autoComplete="off">
          <fieldset className="promotion-panel promotion-fields" disabled={busy}>
            <legend>بيانات الجائزة</legend>
            <div className="promotion-verified">
              <PrizeImage src={quote.image_url} />
              <div><h3>{quote.name}</h3><p>{prizeValue(quote)}</p>
                <p>صالحة حتى <time dir="ltr" dateTime={quote.redeem_expires_at}>{displayTime(quote.redeem_expires_at)}</time> (عمّان)</p>
              </div>
            </div>
            <label>رقم فاتورة الاستبدال من نقطة البيع
              <input className="field" name="receipt" required maxLength={128} />
            </label>
            {quote.kind !== "free_item" && <>
              <label>المبلغ المؤهل للخصم (دينار)
                <input className="field" name="eligible" required inputMode="decimal" maxLength={16} />
              </label>
              <label>صافي السلة قبل خصم الجائزة (عند اختلافه)
                <input className="field" name="purchase" inputMode="decimal" maxLength={16} />
              </label>
            </>}
            {amounts && <p role="status">الخصم {money(amounts.discount)} · صافي المدفوع {money(amounts.paid)}</p>}
          </fieldset>
          <button className="button promotion-primary" disabled={busy}><ShieldCheck aria-hidden="true" />
            {busy ? "جارٍ تنفيذ الطلب…" : amounts || quote.kind === "free_item" ? "تأكيد تسليم الجائزة" : "احسب الخصم قبل التسليم"}
          </button>
          <button className="button button-outline" type="button" onClick={reset} disabled={busy}>تحقق من كوبون آخر</button>
        </form>
      )}
      {completed && <section className="promotion-panel promotion-result" aria-live="polite">
        <h3>تم تسجيل تسليم الجائزة</h3>
        {typeof completed.applied_amount_fils === "number" && <p>الخصم {money(completed.applied_amount_fils)} · صافي المدفوع {money(completed.net_paid_fils ?? null)}</p>}
        <button className="button button-outline" onClick={reset}>تحقق من كوبون آخر</button>
      </section>}
      {notice && <p className="notice notice-error" role="alert">{notice}</p>}
    </div>
  );
}

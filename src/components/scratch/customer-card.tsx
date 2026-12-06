"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download, Gift, Sparkles } from "lucide-react";
import { displayTime } from "@/lib/manager/presentation";
import { couponNumber, issueLinkToken, prizeValue, scratchMessage, type PrizeDetails, type Tier } from "@/lib/scratch-presentation";
import { scratchRequest } from "./request";
import { ScratchCanvas } from "./scratch-canvas";
import { saveCoupon } from "./save-coupon";
import { PrizeImage, QrImage } from "./visuals";

type Card = {
  status?: string;
  error?: string;
  tier?: Tier;
  scratch_threshold_basis_points?: number;
  scratch_expires_at?: string;
  redeem_expires_at?: string;
  prize?: PrizeDetails;
  redeem_token?: string;
  card_number?: string;
  qr_data_url?: string;
};

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function CustomerCard() {
  const hash = useSyncExternalStore(subscribe, () => location.hash, () => undefined);
  if (hash === undefined) return <p className="promotion-state" role="status">جارٍ فتح البطاقة…</p>;
  const token = issueLinkToken(hash);
  if (!token) return <p className="promotion-state" role="alert">افتح البطاقة بمسح رمز الإصدار من المتجر.</p>;
  return <CardFlow key={token} token={token} />;
}

function CardFlow({ token }: { token: string }) {
  const [card, setCard] = useState<Card>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [load, setLoad] = useState(0);
  const [retryProgress, setRetryProgress] = useState<number>();
  const [saving, setSaving] = useState(false);
  const onRequest = useRef<AbortController | null>(null);
  const prizeTitle = useRef<HTMLHeadingElement>(null);
  const focusPrize = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    scratchRequest<Card>("", { token }, controller.signal).then(result => {
      if (!controller.signal.aborted) setCard(result);
    }).catch(() => {
      if (!controller.signal.aborted) setCard({ error: "scratch_unavailable" });
    });
    return () => {
      controller.abort();
      onRequest.current?.abort();
    };
  }, [token, load]);

  useEffect(() => {
    function revalidate(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pageshow", revalidate);
    return () => window.removeEventListener("pageshow", revalidate);
  }, []);

  useEffect(() => {
    if (card?.status === "revealed" && focusPrize.current) {
      prizeTitle.current?.focus();
      focusPrize.current = false;
    }
  }, [card?.status]);

  async function reveal(progress: number) {
    if (onRequest.current) return;
    const controller = new AbortController();
    onRequest.current = controller;
    focusPrize.current = true;
    setBusy(true);
    setNotice("");
    setRetryProgress(progress);
    try {
      const result = await scratchRequest<Card>("", { token, progressBasisPoints: progress }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.error === "rate_limited" || result.error === "scratch_unavailable" || result.error === "internal_error") {
        setNotice(scratchMessage(result.error));
      } else {
        setCard(result);
        setRetryProgress(undefined);
      }
    } catch {
      if (!controller.signal.aborted) setNotice(scratchMessage(""));
    } finally {
      onRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function save(code: string, qr: string, prize: PrizeDetails, expires: string, tier: Tier, cardNumber?: string) {
    setSaving(true);
    setNotice("");
    try {
      await saveCoupon(code, qr, prize, expires, tier, cardNumber);
    } catch {
      setNotice("تعذر حفظ الصورة. التقط لقطة شاشة للاحتفاظ بالجائزة.");
    } finally {
      setSaving(false);
    }
  }

  if (!card) return <p className="promotion-state" role="status">جارٍ فتح البطاقة…</p>;

  if (card.status === "issued" && card.tier && card.scratch_threshold_basis_points && card.scratch_expires_at) {
    const gold = card.tier === "premium";
    return (
      <>
        <h1 className="promotion-customer-title">اكشط واربح!</h1>
        <h2 className={`promotion-tier ${gold ? "promotion-gold" : "promotion-silver"}`}>
          {gold ? "البطاقة الذهبية" : "البطاقة الفضية"}
        </h2>
        <section className={`promotion-metal ${gold ? "promotion-gold" : "promotion-silver"}`}>
          <p className="promotion-metal-label"><Sparkles aria-hidden="true" /> بطاقة الربح <Sparkles aria-hidden="true" /></p>
          <ScratchCanvas tier={card.tier} threshold={card.scratch_threshold_basis_points} busy={busy} onReveal={reveal} />
          <Gift className="promotion-metal-gift" aria-hidden="true" />
        </section>
        <p className="promotion-instruction">اخدش البطاقة بإصبعك لاكتشاف جائزتك.</p>
        <p className="promotion-time">صالحة للخدش حتى <time dir="ltr" dateTime={card.scratch_expires_at}>{displayTime(card.scratch_expires_at)}</time> (عمّان)</p>
        {notice && <p role="alert" className="notice notice-error">{notice}</p>}
        {notice && retryProgress !== undefined && (
          <button className="button button-outline" disabled={busy} onClick={() => void reveal(retryProgress)}>حاول الكشف مرة أخرى</button>
        )}
      </>
    );
  }

  const { prize, redeem_token: code, card_number: cardNumber, qr_data_url: qr, redeem_expires_at: expires, tier } = card;
  if (card.status === "revealed" && prize && code && qr && expires && tier) {
    return (
      <>
        <h1 className="promotion-customer-title" ref={prizeTitle} tabIndex={-1}>مبروك!</h1>
        <p className="promotion-congratulations">لقد ربحت جائزتك</p>
        <section className={`promotion-metal promotion-coupon ${tier === "premium" ? "promotion-gold" : "promotion-silver"}`}>
          <h2>{prize.name}</h2>
          <p>{prizeValue(prize)}</p>
          <PrizeImage src={prize.image_url} />
          <div className="promotion-coupon-details">
            <QrImage src={qr} label="رمز استبدال الجائزة" />
            <div>
              <h3>{cardNumber ? "رقم البطاقة" : "رمز الاستبدال"}</h3>
              <code dir="ltr" className={cardNumber ? "promotion-card-number" : undefined}>{cardNumber ?? couponNumber(code)}</code>
              {cardNumber && <details>
                <summary>رمز الاستبدال الطويل</summary>
                <p dir="ltr" className="break-all">{couponNumber(code)}</p>
              </details>}
              <p>صالحة حتى <time dir="ltr" dateTime={expires}>{displayTime(expires)}</time> (عمّان)</p>
            </div>
          </div>
        </section>
        <p className="promotion-instruction">أبرز {cardNumber ? "رقم البطاقة أو رمز الاستبدال" : "الرمز"} عند زيارتك القادمة. صالح للاستبدال مرة واحدة.</p>
        <button type="button" className="button promotion-primary" disabled={saving} onClick={() => void save(code, qr, prize, expires, tier, cardNumber)}>
          <Download aria-hidden="true" size={20} /> {saving ? "جارٍ تجهيز الصورة…" : "احفظ صورة الجائزة"}
        </button>
        <p className="promotion-time">يمكنك أيضًا التقاط لقطة للشاشة. احتفظ بالرمز لنفسك.</p>
        {notice && <p role="alert" className="notice notice-error">{notice}</p>}
      </>
    );
  }

  const status = card.error ?? card.status ?? "";
  const retry = ["scratch_unavailable", "internal_error", "rate_limited"].includes(status);
  return (
    <div className="promotion-state">
      <h1>بطاقة اكشط واربح</h1>
      <p role="alert">{scratchMessage(status)}</p>
      {retry && <button className="button button-outline" onClick={() => { setCard(undefined); setLoad(load + 1); }}>أعد المحاولة</button>}
    </div>
  );
}

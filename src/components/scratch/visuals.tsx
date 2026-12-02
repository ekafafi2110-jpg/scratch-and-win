"use client";

import { useState } from "react";
import { Gift, QrCode as QrIcon } from "lucide-react";

export function GiftArt() {
  return (
    <div className="promotion-art" aria-hidden="true">
      <span>✦</span><i className="promotion-parcel"><b /><b /></i><span>✦</span>
    </div>
  );
}

export function QrImage({ src, label }: { src: string; label: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- server-generated QR is a PNG data URL.
    <img className="promotion-qr" src={src} alt={label} width={220} height={220} />
  );
}

export function PrizeImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <Gift className="promotion-prize-icon" aria-hidden="true" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- short-lived URL fetched directly from storage.
    <img className="promotion-prize-photo" src={src} alt="" width={128} height={128} referrerPolicy="no-referrer"
      onError={() => setFailed(true)} />
  );
}

export function QrMark() {
  return <QrIcon aria-hidden="true" size={31} />;
}

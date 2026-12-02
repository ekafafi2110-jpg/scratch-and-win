"use client";

import { useState, type FormEvent } from "react";
import { Gift, ImagePlus, Pencil, Plus, Tag, Ticket } from "lucide-react";
import { prizeKinds, type Prize, type PrizeKind } from "@/lib/manager/campaign";
import { decimalUnits, displayPercent, money, showUnits } from "@/lib/manager/presentation";
import { managerResponse, messageOf } from "./request";

function prizeDetail(prize: Prize) {
  if (prize.kind === "voucher") return money(prize.valueFils);
  if (prize.kind === "percentage_discount") return displayPercent((prize.discountBasisPoints ?? 0) / 100);
  return prize.costFils === null ? "صنف مجاني" : `التكلفة ${money(prize.costFils)}`;
}

export function PrizeEditor({ prizes, previews, savePrize, continueNext }: {
  prizes: Prize[]; previews: Record<string, string>; savePrize: (prize: Prize, preview?: string) => Promise<boolean>;
  continueNext: () => void;
}) {
  const [selected, setSelected] = useState<Prize | null | undefined>();
  return (
    <div className="campaign-grid">
      <section className="panel">
        <div className="section-heading"><Gift size={20} aria-hidden="true" /><h2>الجوائز المعرّفة</h2></div>
        {prizes.length === 0 && <p className="panel-note">أضف جائزة لتوزيعها على الفئات.</p>}
        <ul className="prize-list">
          {prizes.map(prize => {
            const Icon = prize.kind === "voucher" ? Ticket : prize.kind === "percentage_discount" ? Tag : Gift;
            return (
              <li key={prize.id}>
                <span className="prize-icon"><Icon size={21} aria-hidden="true" /></span>
                <div><strong>{prize.name}</strong><small>{prizeDetail(prize)}</small></div>
                <button type="button" className="icon-button" aria-label={`تعديل ${prize.name}`} onClick={() => setSelected(prize)}>
                  <Pencil size={17} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="button button-outline full-button" onClick={() => setSelected(null)}>
          <Plus size={18} aria-hidden="true" /> إضافة جائزة
        </button>
        <button type="button" className="button button-primary full-button" onClick={continueNext}>حفظ ومتابعة</button>
      </section>
      {selected !== undefined && <PrizeForm key={selected?.id ?? "new"} prize={selected} previews={previews}
        onSave={savePrize} onCancel={() => setSelected(undefined)} />}
    </div>
  );
}

function PrizeForm({ prize, previews, onSave, onCancel }: {
  prize: Prize | null; previews: Record<string, string>;
  onSave: (prize: Prize, preview?: string) => Promise<boolean>; onCancel: () => void;
}) {
  const [kind, setKind] = useState<PrizeKind>(prize?.kind ?? "percentage_discount");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removeImage, setRemoveImage] = useState(false);
  const [draftId] = useState(() => prize?.id ?? crypto.randomUUID());
  const [image, setImage] = useState<{ path: string; file: File; preview: string }>();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [chosenFile, setChosenFile] = useState<File>();
  const currentImage = !removeImage && (previewUrl || (prize?.imagePath && previews[prize.imagePath]));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = String(form.get("amount") ?? "");
    const name = String(form.get("name") ?? "").trim();
    const amount = value.trim() ? decimalUnits(value, kind === "percentage_discount" ? 2 : 3) : null;
    const max = kind === "percentage_discount" ? 10000 : 2147483647;
    if (!name || (kind !== "free_item" && (amount === null || amount < 1))
      || (amount !== null && (!Number.isInteger(amount) || amount > max))) {
      setError("أدخل اسم الجائزة وقيمة صالحة بدقة تصل إلى ثلاث منازل للدينار أو منزلتين للنسبة.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      let uploaded = image;
      const file = removeImage ? undefined : chosenFile;
      if (kind === "free_item" && file instanceof File && file.size > 0 && file !== uploaded?.file) {
        if (file.size > 2 * 1024 * 1024) throw new Error("الحد الأقصى لحجم الصورة 2 ميغابايت.");
        const { path } = await managerResponse<{ path: string }>(await fetch("/api/manager/prize-images", {
          method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" },
        }));
        const preview = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        uploaded = { path, file, preview };
        setImage(uploaded);
        setPreviewUrl(preview);
      }
      const imagePath = kind === "free_item" ? uploaded?.path ?? (removeImage ? null : prize?.imagePath ?? null) : null;
      const saved = await onSave({
        id: draftId, name, kind,
        valueFils: kind === "voucher" ? amount : null,
        discountBasisPoints: kind === "percentage_discount" ? amount : null,
        costFils: kind === "free_item" ? amount : null, imagePath,
      }, uploaded?.preview);
      if (saved) onCancel();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  const initialAmount = kind === "voucher" ? prize?.valueFils : kind === "percentage_discount"
    ? prize?.discountBasisPoints : prize?.costFils;
  return (
    <form onSubmit={submit} className="panel prize-form" aria-busy={busy}>
      <div className="section-heading"><Pencil size={20} aria-hidden="true" /><h2>{prize ? "تعديل الجائزة" : "إضافة جائزة"}</h2></div>
      <label>نوع الجائزة
        <select className="field" value={kind} onChange={event => setKind(event.target.value as PrizeKind)}>
          {Object.entries(prizeKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label>اسم الجائزة <input name="name" className="field" defaultValue={prize?.name} required maxLength={100} /></label>
      <label>{kind === "voucher" ? "قيمة القسيمة (د.أ)" : kind === "percentage_discount" ? "نسبة الخصم (%)" : "تكلفة الصنف (د.أ، اختياري)"}
        <input key={kind} name="amount" className="field numeric" inputMode="decimal" required={kind !== "free_item"}
          defaultValue={initialAmount === undefined || initialAmount === null ? "" :
            showUnits(initialAmount, kind === "percentage_discount" ? 2 : 3)} />
      </label>
      {kind === "free_item" && <div className="prize-image-field">
        <label><ImagePlus size={18} aria-hidden="true" /> صورة الجائزة (اختياري)
          <input name="file" type="file" accept="image/png,image/jpeg,image/webp" className="field" onChange={event => {
            setChosenFile(event.target.files?.[0]);
            setRemoveImage(false);
          }} />
        </label>
        {currentImage && (
          // eslint-disable-next-line @next/next/no-img-element -- Local preview or short-lived private Storage URL.
          <img src={currentImage} alt="صورة الجائزة" width={84} height={84} />
        )}
        {(prize?.imagePath || previewUrl) && <label className="check">
          <input type="checkbox" checked={removeImage} onChange={event => {
            setRemoveImage(event.target.checked);
            if (event.target.checked) { setImage(undefined); setPreviewUrl(undefined); }
          }} /> إزالة الصورة
        </label>}
      </div>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="button-row">
        <button className="button button-primary" disabled={busy}>حفظ الجائزة</button>
        <button type="button" className="button button-quiet" onClick={onCancel} disabled={busy}>إغلاق</button>
      </div>
    </form>
  );
}

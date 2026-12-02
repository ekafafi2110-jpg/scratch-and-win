"use client";

import { useState } from "react";
import { Award, Check, Crown, Layers, Plus, Trash2 } from "lucide-react";
import { allocationTotal, canPublish, maxSlots, tierNames, tiers, type CampaignDraft, type Tier } from "@/lib/manager/campaign";

type Allocation = CampaignDraft["allocations"][number];

export function Distribution({ draft, onChange, save, publish, version }: {
  draft: CampaignDraft; onChange: (next: CampaignDraft) => void;
  save: () => void; publish: () => void; version: number;
}) {
  const [tier, setTier] = useState<Tier>("standard");
  const [confirm, setConfirm] = useState(false);
  const rows = draft.allocations.filter(row => row.tier === tier);
  const used = new Set(rows.map(row => row.prizeId));
  const available = draft.prizes.find(prize => !used.has(prize.id));
  const total = allocationTotal(draft, tier);
  const matches = total === draft.counts[tier];
  const ready = canPublish(draft);

  const amend = (row: Allocation, change: Partial<Allocation>) => onChange({
    ...draft, allocations: draft.allocations.map(item => item === row ? { ...row, ...change } : item),
  });

  return (
    <section className="panel distribution">
      <div className="section-heading"><Layers size={20} aria-hidden="true" /><h2>توزيع الجوائز على الفئة</h2></div>
      <div className="segmented tier-tabs" role="group" aria-label="فئة الجوائز">
        {tiers.map(item => {
          const Icon = item === "standard" ? Award : Crown;
          return <button className={`tier-${item}`} type="button" key={item} aria-pressed={tier === item}
            onClick={() => { setTier(item); setConfirm(false); }}>
            <Icon size={20} aria-hidden="true" /> {tierNames[item]}
          </button>;
        })}
      </div>
      <label className="count-field">عدد الكوبونات للفئة
        <input className="field numeric" type="number" min={0} max={maxSlots} value={draft.counts[tier]} onChange={event =>
          onChange({ ...draft, counts: { ...draft.counts, [tier]: Number(event.target.value) } })} />
      </label>
      {rows.length === 0 && <p className="panel-note">أضف جائزة معرّفة لهذه الفئة.</p>}
      <div className="allocation-list">
        {rows.map((row, index) => (
          <div key={index} className="allocation-row">
            <label>الجائزة
              <select className="field" value={row.prizeId} onChange={event => amend(row, { prizeId: event.target.value })}>
                {draft.prizes.filter(prize => prize.id === row.prizeId || !used.has(prize.id))
                  .map(prize => <option key={prize.id} value={prize.id}>{prize.name}</option>)}
              </select>
            </label>
            <label>الكمية <input className="field numeric" type="number" min={0} max={maxSlots} value={row.quantity}
              onChange={event => amend(row, { quantity: Number(event.target.value) })} /></label>
            <label>الاحتياطي <input className="field numeric" type="number" min={0} max={maxSlots} value={row.reserveQuantity}
              onChange={event => amend(row, { reserveQuantity: Number(event.target.value) })} /></label>
            <button type="button" className="icon-button" aria-label={`حذف صف الجائزة ${index + 1}`} onClick={() =>
              onChange({ ...draft, allocations: draft.allocations.filter(item => item !== row) })}>
              <Trash2 size={17} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="button button-outline full-button" disabled={!available} onClick={() => {
        if (available) onChange({ ...draft, allocations: [...draft.allocations, {
          prizeId: available.id, tier, quantity: 1, reserveQuantity: 0,
        }] });
      }}><Plus size={18} aria-hidden="true" /> إضافة جائزة للتوزيع</button>
      <p className={`notice ${matches ? "notice-success" : "notice-error"}`} aria-live="polite">
        {matches && <Check size={18} aria-hidden="true" />}
        <span>إجمالي الجوائز <b dir="ltr">{total} / {draft.counts[tier]}</b>
          {!matches && " · الكمية غير مطابقة لعدد الكوبونات"}</span>
      </p>
      <p className="panel-note">الاحتياطي منفصل عن عدد الكوبونات المتاحة للإصدار.</p>
      {!ready && draft.allocations.length > 0 && <p className="panel-note">
        يتطلب النشر تطابق كميات الفئتين وكمية ممولة لكل جائزة. الحد الأقصى 100 ألف جائزة للدفعة.
      </p>}
      <div className="button-row">
        <button type="button" className="button button-quiet" onClick={save}>حفظ توزيع المسودة</button>
        <button type="button" className="button button-primary" disabled={!ready} onClick={() => setConfirm(true)}>إطلاق الحملة</button>
      </div>
      {confirm && ready && <div className="publish-confirm" role="group" aria-label="تأكيد نشر الدفعة">
        <p>{version > 0 ? "ستصبح هذه الدفعة مصدر المخزون للإصدارات الجديدة. تبقى البطاقات السابقة مرتبطة بدفعاتها."
          : "سيبدأ الإصدار وفق جدول الحملة بعد نشر الدفعة."}</p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={publish}>تأكيد إطلاق الحملة</button>
          <button type="button" className="button button-quiet" onClick={() => setConfirm(false)}>رجوع</button>
        </div>
      </div>}
    </section>
  );
}

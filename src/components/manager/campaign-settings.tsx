"use client";

import { useState, type FormEvent } from "react";
import { CalendarClock, Layers, Settings2 } from "lucide-react";
import type { Settings } from "@/lib/manager/campaign";
import { decimalUnits, money, parseHours, showHours, showUnits } from "@/lib/manager/presentation";

export function CampaignSettings({ value, onChange, save, published, paused, changePause }: {
  value: Settings; onChange: (next: Settings) => void; save: () => void; published: boolean;
  paused: boolean; changePause: (reason: string) => Promise<boolean>;
}) {
  const [limited, setLimited] = useState(value.endsAt !== null);
  const [standard, setStandard] = useState(showUnits(value.standardMinimumFils, 3));
  const [premium, setPremium] = useState(showUnits(value.premiumMinimumFils, 3));
  const [hours, setHours] = useState(showHours(value.scratchSeconds));
  const [pauseOpen, setPauseOpen] = useState(false);
  const update = (change: Partial<Settings>) => onChange({ ...value, ...change });

  async function pause(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    if (await changePause(reason)) setPauseOpen(false);
  }

  return (
    <div className="campaign-grid">
      <form className="panel settings-form" onSubmit={event => { event.preventDefault(); save(); }}>
        <div className="section-heading"><Settings2 size={20} aria-hidden="true" /><h2>إعدادات الحملة</h2></div>
        <label>اسم الحملة
          <input className="field" value={value.name} onChange={event => update({ name: event.target.value })}
            required maxLength={100} readOnly={published} />
        </label>
        <fieldset className="schedule">
          <legend><CalendarClock size={17} aria-hidden="true" /> جدول الحملة</legend>
          {published && <p className="panel-note">لتغيير اسم الحملة أو جدولها، أنشئ حملة جديدة.</p>}
          {!published && <div className="choice-row">
            <label className="check"><input type="radio" name="schedule" checked={!limited} onChange={() => {
              setLimited(false); update({ endsAt: null });
            }} /> مستمرة</label>
            <label className="check"><input type="radio" name="schedule" checked={limited} onChange={() => setLimited(true)} /> فترة محددة</label>
          </div>}
          <label>تبدأ في {(!limited && !published) && "(اختياري، بتوقيت عمّان)"}
            <input type="datetime-local" className="field" value={value.startsAt ?? ""} required={limited}
              readOnly={published} onChange={event => update({ startsAt: event.target.value || null })} />
          </label>
          {!limited && published && <p className="panel-note">حملة مستمرة</p>}
          {limited && <label>تنتهي في (بتوقيت عمّان)
            <input type="datetime-local" className="field" value={value.endsAt ?? ""} required readOnly={published}
              onChange={event => update({ endsAt: event.target.value || null })} />
          </label>}
        </fieldset>
        <fieldset className="eligibility">
          <legend><Layers size={17} aria-hidden="true" /> شرائح الأهلية حسب مبلغ الفاتورة</legend>
          <div className="tier-rule stock-standard">
            <strong>الفضية</strong>
            <label>من (د.أ)<input className="field numeric" inputMode="decimal" required value={standard} onChange={event => {
              setStandard(event.target.value); update({ standardMinimumFils: decimalUnits(event.target.value, 3) });
            }} /></label>
            <span>إلى أقل من {Number.isFinite(value.premiumMinimumFils) ? money(value.premiumMinimumFils) : "—"}</span>
          </div>
          <div className="tier-rule stock-premium">
            <strong>الذهبية</strong>
            <label>من (د.أ)<input className="field numeric" inputMode="decimal" required value={premium} onChange={event => {
              setPremium(event.target.value); update({ premiumMinimumFils: decimalUnits(event.target.value, 3) });
            }} /></label>
            <span>فأكثر، بلا سقف</span>
          </div>
        </fieldset>
        <div className="compact-fields">
          <label>صلاحية البطاقة (بالساعات)
            <input className="field numeric" inputMode="decimal" required value={hours}
              aria-invalid={Number.isNaN(value.scratchSeconds)} onChange={event => {
                setHours(event.target.value);
                update({ scratchSeconds: parseHours(event.target.value) });
              }} />
            {Number.isNaN(value.scratchSeconds) && <small>أدخل مدة موجبة حتى ست منازل عشرية.</small>}
          </label>
          <label>صلاحية الجائزة <input className="field" value="٧ أيام من الكشف" readOnly /></label>
          <label>تنبيه انخفاض المخزون (%)
            <input className="field numeric" type="number" min={1} max={100} required value={value.warningPercent}
              onChange={event => update({ warningPercent: Number(event.target.value) })} />
          </label>
          <label>تنبيه المخزون الحرج (%)
            <input className="field numeric" type="number" min={1} max={value.warningPercent} required value={value.criticalPercent}
              onChange={event => update({ criticalPercent: Number(event.target.value) })} />
          </label>
        </div>
        <label className="check"><input type="checkbox" checked={value.releaseUnrevealedStock}
          onChange={event => update({ releaseUnrevealedStock: event.target.checked })} /> إعادة الجوائز غير المكشوفة إلى المخزون عند انتهاء البطاقة</label>
        <button className="button button-primary full-button">حفظ الإعدادات في المسودة</button>
      </form>
      {published && <section className="panel">
        <div className="section-heading"><h2>إصدار البطاقات</h2></div>
        <p className="notice">{paused ? "الإصدار موقوف" : "الإصدار حسب الجدول"}</p>
        {!pauseOpen && <button type="button" className="button button-outline" onClick={() => setPauseOpen(true)}>
          {paused ? "استئناف الإصدار" : "إيقاف الإصدار"}
        </button>}
        {pauseOpen && <form onSubmit={pause} className="settings-form">
          <label>سبب {paused ? "الاستئناف" : "الإيقاف"}<input className="field" name="reason" required maxLength={300} /></label>
          <div className="button-row">
            <button className="button button-primary">تأكيد</button>
            <button type="button" className="button button-quiet" onClick={() => setPauseOpen(false)}>رجوع</button>
          </div>
        </form>}
      </section>}
    </div>
  );
}

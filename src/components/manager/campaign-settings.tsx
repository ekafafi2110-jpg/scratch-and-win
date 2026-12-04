"use client";

import { useState, type FormEvent } from "react";
import { CalendarClock, Layers, Settings2 } from "lucide-react";
import type { Settings } from "@/lib/manager/campaign";
import { asciiDigits, currencyLabel, decimalUnits, money, parseHours, showHours, showUnits } from "@/lib/manager/presentation";
import { InfoTip } from "./info-tip";

import type { IssuanceAction } from "./campaign-editor";

const actions = {
  pause: { label: "إيقاف مؤقت", reason: "سبب الإيقاف" },
  resume: { label: "استئناف الإصدار", reason: "سبب الاستئناف" },
  cancel: { label: "إلغاء الحملة نهائيًا", reason: "سبب الإلغاء" },
};

export function CampaignSettings({ value, onChange, save, continueNext, published, paused, cancelled, ended, changeIssuance }: {
  value: Settings; onChange: (next: Settings) => void; save: () => void; continueNext: () => void; published: boolean;
  paused: boolean; cancelled: boolean; ended: boolean; changeIssuance: (action: IssuanceAction, reason: string) => Promise<boolean>;
}) {
  const [limited, setLimited] = useState(value.endsAt !== null);
  const [standard, setStandard] = useState(showUnits(value.standardMinimumFils, 3));
  const [premium, setPremium] = useState(showUnits(value.premiumMinimumFils, 3));
  const [hours, setHours] = useState(showHours(value.scratchSeconds));
  const [pendingAction, setPendingAction] = useState<IssuanceAction | null>(null);
  const update = (change: Partial<Settings>) => onChange({ ...value, ...change });

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (pendingAction && await changeIssuance(pendingAction, reason)) setPendingAction(null);
  }

  return (
    <div className="campaign-grid">
      <form onSubmit={event => { event.preventDefault(); save(); }}>
        <fieldset disabled={cancelled || ended} className="panel settings-form">
        <div className="section-heading"><Settings2 size={20} aria-hidden="true" /><h2>إعدادات الحملة</h2></div>
        <label>اسم الحملة
          <input className="field" value={value.name} onChange={event => update({ name: event.target.value })}
            required maxLength={100} readOnly={published} />
        </label>
        {published && !cancelled && <p className="panel-note">لتغيير اسم الحملة أو جدولها، أنشئ حملة جديدة.</p>}
        {!published && <fieldset className="schedule">
          <legend><CalendarClock size={17} aria-hidden="true" /> جدول الحملة</legend>
          <div className="choice-row">
            <label className="check"><input type="radio" name="schedule" checked={!limited} onChange={() => {
              setLimited(false); update({ endsAt: null });
            }} /> فترة مفتوحة</label>
            <label className="check"><input type="radio" name="schedule" checked={limited} onChange={() => setLimited(true)} /> فترة محددة</label>
          </div>
          <label>من {limited ? "(بتوقيت عمّان)" : "(اختياري، بتوقيت عمّان)"}
            <input type="datetime-local" lang="en-GB" className="field" value={value.startsAt ?? ""} required={limited}
              onChange={event => update({ startsAt: event.target.value || null })} />
          </label>
          {limited && <label>إلى (بتوقيت عمّان)
            <input type="datetime-local" lang="en-GB" className="field" value={value.endsAt ?? ""} required
              onChange={event => update({ endsAt: event.target.value || null })} />
          </label>}
        </fieldset>}
        <fieldset className="eligibility">
          <legend><Layers size={17} aria-hidden="true" /> شرائح الأهلية حسب مبلغ الفاتورة</legend>
          <div className="tier-rule stock-standard">
            <strong>الفضية</strong>
            <label>من
              <span className="currency-field">
                <input className="field numeric" aria-label="الحد الأدنى للفئة الفضية بالدينار" inputMode="decimal"
                  required value={standard} onChange={event => {
                    setStandard(asciiDigits(event.target.value));
                    update({ standardMinimumFils: decimalUnits(event.target.value, 3) });
                  }} />
                <span>{currencyLabel}</span>
              </span>
            </label>
            <span>إلى أقل من {Number.isFinite(value.premiumMinimumFils) ? money(value.premiumMinimumFils) : "—"}</span>
          </div>
          <div className="tier-rule stock-premium">
            <strong>الذهبية</strong>
            <label>من
              <span className="currency-field">
                <input className="field numeric" aria-label="الحد الأدنى للفئة الذهبية بالدينار" inputMode="decimal"
                  required value={premium} onChange={event => {
                    setPremium(asciiDigits(event.target.value));
                    update({ premiumMinimumFils: decimalUnits(event.target.value, 3) });
                  }} />
                <span>{currencyLabel}</span>
              </span>
            </label>
            <span>فأكثر، بلا سقف</span>
          </div>
        </fieldset>
        <div className="compact-fields">
          <label>صلاحية البطاقة (بالساعات)
            <input className="field numeric" inputMode="decimal" required value={hours}
              aria-invalid={Number.isNaN(value.scratchSeconds)} onChange={event => {
                setHours(asciiDigits(event.target.value));
                update({ scratchSeconds: parseHours(event.target.value) });
              }} />
            {Number.isNaN(value.scratchSeconds) && <small>أدخل مدة موجبة حتى ست منازل عشرية.</small>}
          </label>
          <label>صلاحية الجائزة <input className="field" value="7 أيام من الكشف" readOnly /></label>
          <label>تنبيه انخفاض المخزون (%)
            <input className="field numeric" type="number" min={1} max={100} required value={value.warningPercent}
              onChange={event => update({ warningPercent: Number(event.target.value) })} />
          </label>
          <label>تنبيه المخزون الحرج (%)
            <input className="field numeric" type="number" min={1} max={value.warningPercent} required value={value.criticalPercent}
              onChange={event => update({ criticalPercent: Number(event.target.value) })} />
          </label>
        </div>
        <fieldset className="schedule">
          <legend>التجديد التلقائي لكل فئة</legend>
          <div className="helper-with-info">
            <p className="panel-note">يمكن إضافة دورة التوزيع المعتمدة عند النفاد خلال مدة الحملة.</p>
            <InfoTip label="التجديد التلقائي">السقف اختياري ولا يشمل الدورة الأصلية. يُطبّق المحرك الحد لكل فئة، ولا يغيّر البطاقات الصادرة.</InfoTip>
          </div>
          <label className="check switch-row"><input type="checkbox" role="switch" checked={value.renewalEnabled}
            onChange={event => update({ renewalEnabled: event.target.checked })} /> تفعيل التجديد عند نفاد مخزون الفئة</label>
          <div className="label-with-help">
            <label>الحد الأقصى لمرات التجديد
              <input className="field numeric" type="number" min={0} max={2147483647} step={1}
                placeholder="بلا حد" value={value.renewalLimit ?? ""}
                onChange={event => update({ renewalLimit: event.target.value === "" ? null : event.target.valueAsNumber })} />
            </label>
            <InfoTip label="سقف التجديد">اترك الحقل فارغًا للتجديد بلا حد، أو أدخل صفرًا لمنع التجديد. يتقدم العداد مع كل دورة مكتملة ولا يُعاد ضبطه بتعديل السقف.</InfoTip>
          </div>
        </fieldset>
          <div className="label-with-help">
            <label className="check"><input type="checkbox" checked={value.releaseUnrevealedStock} disabled={published}
              onChange={event => update({ releaseUnrevealedStock: event.target.checked })} /> إعادة الجوائز غير المكشوفة إلى المخزون عند انتهاء البطاقة</label>
            <InfoTip label="إعادة الجائزة عند انتهاء البطاقة">عند انتهاء بطاقة لم تُكشف، تعود جائزتها للمخزون. لا يغيّر هذا البطاقات التي سبق إصدارها أو الجوائز المكشوفة.</InfoTip>
          </div>
        {!cancelled && !ended && <div className="button-row">
          <button type="button" className="button button-quiet" onClick={save}>حفظ الإعدادات</button>
          {!published && <button type="button" className="button button-primary" onClick={continueNext}>حفظ ومتابعة</button>}
        </div>}
        </fieldset>
      </form>
      {published && <section className="panel">
        <div className="section-heading"><h2>إصدار البطاقات</h2></div>
        <p className="notice">{cancelled ? "الحملة ملغاة نهائيًا" : ended ? "انتهت الحملة" : paused ? "الإصدار موقوف مؤقتًا" : "الإصدار حسب الجدول"}</p>
        {!cancelled && !ended && !pendingAction && <div className="button-row">
          <button type="button" className="button button-outline" onClick={() => setPendingAction(paused ? "resume" : "pause")}>
            {actions[paused ? "resume" : "pause"].label}
          </button>
          <button type="button" className="button button-outline" onClick={() => setPendingAction("cancel")}>
            {actions.cancel.label}
          </button>
        </div>}
        {!cancelled && !ended && pendingAction && <form key={pendingAction} onSubmit={confirm} className="settings-form">
          <h3>تأكيد {actions[pendingAction].label}</h3>
          {pendingAction !== "resume" && <p className="panel-note">
            {pendingAction === "cancel" ? "يتوقف الإصدار نهائيًا. " : "يتوقف الإصدار حتى تستأنفه. "}
            تبقى البطاقات الصادرة صالحة وفق شروطها، وتبقى سجلات الاستحقاقات التاريخية محفوظة.
          </p>}
          <label>{actions[pendingAction].reason}<input className="field" name="reason" required maxLength={300} /></label>
          <div className="button-row">
            <button className="button button-primary">تأكيد</button>
            <button type="button" className="button button-quiet" onClick={() => setPendingAction(null)}>رجوع</button>
          </div>
        </form>}
      </section>}
    </div>
  );
}

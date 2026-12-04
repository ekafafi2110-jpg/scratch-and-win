import Link from "next/link";
import { Activity, BellRing, CircleX, Clock3, Gauge, Gift, QrCode, ScanLine, Ticket } from "lucide-react";
import { displayDate, displayNumber, displayPercent } from "@/lib/manager/presentation";
import { CampaignPicker } from "@/components/manager/campaign-picker";
import { PageHeading } from "@/components/manager/page-heading";
import { tierNames } from "@/lib/manager/campaign";
import { getCampaigns, getDashboardInventory, getDashboardStats, pageManager } from "@/lib/manager/server";

export const metadata = { title: "لوحة التحكم | مساحة المدير" };

export default async function ManagerDashboard({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const { client, access } = await pageManager();
  const campaigns = await getCampaigns(client);
  const { campaign: requested } = await searchParams;
  const campaign = campaigns.find(c => c.id === requested);
  const selected = campaign ? [campaign] : campaigns;
  const [stats, inventories] = await Promise.all([
    getDashboardStats(client, campaign?.id ?? null),
    Promise.all(selected.map(async item => ({ campaign: item, ...await getDashboardInventory(client, access, item.id) }))),
  ]);
  const metrics = [
    { label: "البطاقات الممنوحة", value: stats.issued, icon: Ticket, color: "rose" },
    { label: "الجوائز المستبدلة", value: stats.redeemed, icon: Gift, color: "lavender" },
    { label: "الإصدارات الاستثنائية", value: stats.exceptional, icon: Ticket, color: "rose" },
    { label: "البطاقات القائمة", value: stats.pending, icon: Clock3, color: "lavender" },
    { label: "البطاقات المنتهية", value: stats.closed, icon: CircleX, color: "rose" },
  ];
  const maxDaily = Math.max(1, ...stats.activity.map(day => day.issued));

  return (
    <>
      <PageHeading title="لوحة التحكم" description="أداء الحملات والبطاقات ومخزون الجوائز" icon={Gauge} />
      <div className="button-row mb-4">
        <Link className="button button-primary" href="/manager/issue"><QrCode size={18} aria-hidden="true" /> إصدار بطاقة</Link>
        <Link className="button button-outline" href="/manager/redeem"><ScanLine size={18} aria-hidden="true" /> استبدال الجائزة</Link>
      </div>
      <CampaignPicker campaigns={campaigns} key={campaign?.id ?? "all"} selected={campaign?.id ?? ""} />
      <div className="metric-grid">
        {metrics.map(({ label, value, icon: Icon, color }) => (
          <article className={`metric metric-${color}`} key={label}>
            <Icon aria-hidden="true" />
            <div><span>{label}</span><strong>{displayNumber(value)}</strong></div>
          </article>
        ))}
      </div>
        <div className="dashboard-grid">
          <section className="panel" id="inventory">
            <div className="section-heading"><BellRing size={20} aria-hidden="true" /><h2>تنبيهات المخزون</h2></div>
            {inventories.map(({ campaign: itemCampaign, stock, alerts }) => (
              <section key={itemCampaign.id} className="campaign-stock" aria-label={itemCampaign.name}>
                <h3>{itemCampaign.name}</h3>
                {stock.length === 0 && <p className="panel-note">يظهر المخزون بعد اعتماد توزيع الجوائز.</p>}
                {stock.map(item => {
                  const levels = alerts.filter(alert => alert.tier === item.tier).map(alert => alert.kind);
                  const alert = levels.includes("stock_exhausted") ? "نفد المخزون" : levels.includes("stock_critical")
                    ? "المخزون حرج" : levels.includes("stock_warning") ? "المخزون منخفض" : null;
                  return (
                    <div className={`stock-line stock-${item.tier}`} key={item.tier}>
                      <div><strong>جوائز الفئة {tierNames[item.tier]}</strong>
                        <p>الدورة {item.cycle_no + 1} · الكمية {item.quantity} · المصدرة {item.issued} · المتبقية {item.remaining}</p>
                        <p>استهلاك الدورة {displayPercent(item.quantity ? 100 * item.issued / item.quantity : 0)}</p>
                        <p>التجديد {item.renewal_enabled ? "مفعّل" : "متوقف"} · المنفذ {item.renewals_done} · السقف {item.renewal_limit ?? "∞"} · المتبقي {item.renewals_remaining ?? "∞"}</p>
                        <p>إجمالي البطاقات العادية {item.total_issued}</p>
                        {item.state === "renewable" && <p>تُضاف دورة عند الإصدار المؤهل التالي.</p>}
                        {item.state === "stock_exhausted" && <p>الإصدار متوقف لهذه الفئة.</p>}
                        {alert && <span className="badge badge-expired">{alert}</span>}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
            {campaigns.length === 0 && <Link className="button button-primary" href="/manager/campaigns?campaign=new">إنشاء حملة جديدة</Link>}
          </section>
          <section className="panel">
            <div className="section-heading"><Activity size={20} aria-hidden="true" /><h2>نشاط الحملات</h2></div>
            <p className="panel-note">البطاقات الممنوحة خلال آخر 7 أيام</p>
            <ul className="activity-list">
              {stats.activity.map((day, index) => (
                <li key={day.day}>
                  <span>{index === 0 ? "اليوم" : index === 1 ? "أمس" : displayDate(day.day)}</span>
                  <meter min={0} max={maxDaily} value={day.issued} aria-label={`البطاقات في ${displayDate(day.day)}`} />
                  <b>{day.issued}</b>
                </li>
              ))}
            </ul>
          </section>
        </div>
      <div className="rate-panel">
        <div><span>البطاقات غير المستعملة</span><strong>{displayNumber(stats.unused)}</strong></div>
        <div><span>معدل الاستبدال</span><strong dir="ltr">{displayPercent(stats.redemptionRate)}</strong></div>
      </div>
    </>
  );
}

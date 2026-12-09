import Link from "next/link";
import { Activity, BellRing, CircleX, Clock3, Gauge, Gift, Ticket } from "lucide-react";
import { displayDate, displayNumber, displayPercent } from "@/lib/manager/presentation";
import { CampaignPicker } from "@/components/manager/campaign-picker";
import { PageHeading } from "@/components/manager/page-heading";
import { campaignStatus, tierNames } from "@/lib/manager/campaign";
import { getDashboardCampaigns, getDashboardInventory, getDashboardStats, pageManager } from "@/lib/manager/server";

export const metadata = { title: "لوحة التحكم | مساحة المدير" };

export default async function ManagerDashboard({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const { client, access } = await pageManager();
  const entries = await getDashboardCampaigns(client);
  const campaigns = entries.map(item => item.campaign);
  const { campaign: requested } = await searchParams;
  const match = entries.find(item => item.campaign.id === requested);
  const campaign = match?.campaign;
  const selected = match ? [match] : entries;
  const [stats, inventories] = await Promise.all([
    getDashboardStats(client, campaign?.id ?? null),
    Promise.all(selected.map(async ({ campaign, latestVersionId }) => ({
      campaign, ...await getDashboardInventory(client, access, campaign.id, latestVersionId),
    }))),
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
      <CampaignPicker campaigns={campaigns} key={campaign?.id ?? "all"} selected={campaign?.id ?? ""} />
      <div className="metric-grid dashboard-metrics">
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
                <header className="campaign-stock-heading">
                  <h3>{itemCampaign.name}</h3>
                  <span className="badge badge-issued">{campaignStatus(itemCampaign)}</span>
                </header>
                {stock.length === 0 && <p className="panel-note">يظهر المخزون بعد اعتماد توزيع الجوائز.</p>}
                {stock.map(item => {
                  const levels = alerts.filter(alert => alert.tier === item.tier).map(alert => alert.kind);
                  const alert = levels.includes("stock_exhausted") ? "نفد المخزون" : levels.includes("stock_critical")
                    ? "المخزون حرج" : levels.includes("stock_warning") ? "المخزون منخفض" : null;
                  const utilization = item.quantity ? 100 * item.issued / item.quantity : 0;
                  const cycleCounts = [
                    ["متبقية", item.remaining], ["صادرة", item.issued], ["كمية الدورة", item.quantity],
                  ] as const;
                  const renewals = [
                    ["المنفّذة", item.renewals_done],
                    ["السقف", item.renewal_limit],
                    ["المتبقية", item.renewals_remaining],
                  ] as const;
                  return (
                    <article className={`stock-card stock-${item.tier}`} key={item.tier}>
                      <header className="stock-card-heading">
                        <h4>جوائز الفئة {tierNames[item.tier]}</h4>
                        <span>الدورة <bdi>{displayNumber(item.cycle_no + 1)}</bdi></span>
                      </header>
                      <div className="stock-card-body">
                        <dl className="stock-counts">
                          {cycleCounts.map(([label, value]) => (
                            <div key={label}><dt>{label}</dt><dd><bdi>{displayNumber(value)}</bdi></dd></div>
                          ))}
                        </dl>
                        <div className="stock-utilization">
                          <span>استهلاك الدورة</span><bdi>{displayPercent(utilization)}</bdi>
                          <progress aria-label="استهلاك الدورة" max={100} value={utilization} />
                        </div>
                        <div className="stock-renewal">
                          <p><strong>التجديد</strong> · {item.renewal_enabled ? "مفعّل" : "متوقف"}</p>
                          <dl className="stock-counts">
                            {renewals.map(([label, value]) => (
                              <div key={label}><dt>{label}</dt><dd><bdi>{value === null ? "∞" : displayNumber(value)}</bdi></dd></div>
                            ))}
                          </dl>
                        </div>
                        <p className="stock-total">إجمالي البطاقات العادية <bdi>{displayNumber(item.total_issued)}</bdi></p>
                        {item.state === "renewable" && <p>تُضاف دورة عند الإصدار المؤهل التالي.</p>}
                        {item.state === "stock_exhausted" && <p>الإصدار متوقف لهذه الفئة.</p>}
                        {alert && <span className="badge badge-expired">{alert}</span>}
                      </div>
                    </article>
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

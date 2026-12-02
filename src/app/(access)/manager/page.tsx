import Link from "next/link";
import { Activity, BellRing, CircleX, Clock3, Gauge, Gift, Ticket } from "lucide-react";
import { InventoryAction, InventoryFeedback } from "@/components/manager/inventory-action";
import { displayTime, money } from "@/lib/manager/presentation";
import { getPendingIncidents } from "@/lib/manager/inventory";
import { PageHeading } from "@/components/manager/page-heading";
import { tierNames } from "@/lib/manager/campaign";
import { getCampaigns, getDashboard, pageManager } from "@/lib/manager/server";

export const metadata = { title: "لوحة التحكم | مساحة المدير" };

export default async function ManagerDashboard({ searchParams }: { searchParams: Promise<{ campaign?: string; version?: string; incidents?: string }> }) {
  const { client, access } = await pageManager();
  const campaigns = await getCampaigns(client);
  const { campaign: requested, version: requestedVersion, incidents: requestedPage } = await searchParams;
  const page = /^[1-9]\d{0,5}$/.test(requestedPage ?? "") ? Number(requestedPage) : 1;
  const currentTime = new Date().toISOString();
  const activeCampaign = campaigns.find(c => !c.issuance_paused && c.starts_at && Date.parse(c.starts_at) <= Date.parse(currentTime)
    && (!c.ends_at || Date.parse(c.ends_at) > Date.parse(currentTime)));
  const campaign = campaigns.find(c => c.id === requested) ?? activeCampaign ?? campaigns[0];
  const [{ stats, stock, alerts, version, batches }, incidents] = await Promise.all([
    getDashboard(client, access, campaign?.id ?? null, requestedVersion),
    campaign ? getPendingIncidents(client, campaign.id, page) : { rows: [], hasMore: false },
  ]);
  const incidentHref = (next: number) => {
    const query = new URLSearchParams({ campaign: campaign.id, incidents: String(next) });
    if (version) query.set("version", version.id);
    return `/manager?${query}#pending-entitlements`;
  };
  const metrics = [
    { label: "البطاقات الممنوحة", value: stats.issued, icon: Ticket, color: "rose" },
    { label: "الجوائز المستبدلة", value: stats.redeemed, icon: Gift, color: "lavender" },
    { label: "البطاقات القائمة", value: stats.pending, icon: Clock3, color: "lavender" },
    { label: "البطاقات المنتهية", value: stats.closed, icon: CircleX, color: "rose" },
  ];
  const maxDaily = Math.max(1, ...stats.activity.map(day => day.issued));

  return (
    <>
      <PageHeading title="لوحة التحكم" description="أداء الحملات والبطاقات ومخزون الجوائز" icon={Gauge} />
      <div className="metric-grid">
        {metrics.map(({ label, value, icon: Icon, color }) => (
          <article className={`metric metric-${color}`} key={label}>
            <Icon aria-hidden="true" />
            <div><span>{label}</span><strong>{value.toLocaleString("ar-JO")}</strong></div>
          </article>
        ))}
      </div>
      <InventoryFeedback>
        <div className="dashboard-grid">
          <section className="panel" id="inventory">
            <div className="section-heading"><BellRing size={20} aria-hidden="true" /><h2>تنبيهات المخزون</h2></div>
            {(campaigns.length > 1 || batches.length > 1) && <form key={`${campaign.id}:${version?.id}`} action="/manager#inventory" className="filter-form inventory-filter">
              <label>الحملة <select name="campaign" className="field" defaultValue={campaign?.id}>
                {campaigns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
              {batches.length > 1 && <label>الدفعة <select name="version" className="field" defaultValue={version?.id}>
                {batches.map(batch => <option key={batch.id} value={batch.id}>الدفعة {batch.version}</option>)}
              </select></label>}
              <button className="button button-quiet">عرض المخزون</button>
            </form>}
            {campaign && <p className="panel-note">{campaign.name}{version && ` · الدفعة ${version.version}`}</p>}
            {stock.length === 0 && <p className="panel-note">يظهر المخزون بعد نشر دفعة جوائز.</p>}
            {stock.map(item => {
              const levels = alerts.filter(alert => alert.tier === item.tier).map(alert => alert.kind);
              const alert = levels.includes("stock_exhausted") ? "نفد المخزون" : levels.includes("stock_critical")
                ? "المخزون حرج" : levels.includes("stock_warning") ? "المخزون منخفض" : null;
              return (
                <div className={`stock-line stock-${item.tier}`} key={item.tier}>
                  <div><strong>جوائز الفئة {tierNames[item.tier]}</strong>
                    <p>المتاح {item.available} · الاحتياطي {item.sealed_reserve}</p>
                    {alert && <span className="badge badge-expired">{alert}</span>}
                  </div>
                  <Link className="button button-quiet" href={`/manager/campaigns?campaign=${campaign.id}&tab=distribution`}>توزيع الجوائز</Link>
                  {version && item.sealed_reserve > 0 && <div className="stock-actions">
                    <InventoryAction key={version.id} action={{
                      versionId: version.id, batch: version.version, tier: item.tier, quantity: item.sealed_reserve,
                    }} />
                  </div>}
                </div>
              );
            })}
            {campaign && <a className="button button-quiet" href="#pending-entitlements">عرض الاستحقاقات المعلّقة</a>}
            {!campaign && <Link className="button button-primary" href="/manager/campaigns?campaign=new">إنشاء حملة</Link>}
          </section>
          <section className="panel">
            <div className="section-heading"><Activity size={20} aria-hidden="true" /><h2>نشاط الحملات</h2></div>
            <p className="panel-note">البطاقات الممنوحة خلال آخر ٧ أيام</p>
            <ul className="activity-list">
              {stats.activity.map((day, index) => (
                <li key={day.day}>
                  <span>{index === 0 ? "اليوم" : index === 1 ? "أمس" : day.day.slice(5).split("-").reverse().join("/")}</span>
                  <meter min={0} max={maxDaily} value={day.issued} aria-label={`البطاقات في ${day.day}`} />
                  <b>{day.issued}</b>
                </li>
              ))}
            </ul>
          </section>
        </div>
        {campaign && <section className="panel pending-entitlements" id="pending-entitlements">
          <div className="section-heading"><Ticket size={20} aria-hidden="true" /><h2>الاستحقاقات المعلّقة</h2></div>
          <p className="panel-note">{campaign.name}</p>
          {incidents.rows.length === 0 && <p className="panel-note">لا توجد استحقاقات معلّقة في هذه الصفحة.</p>}
          <ul className="pending-list">
            {incidents.rows.map(incident => <li key={incident.id}>
              <div>
                <strong>الفاتورة <bdi>{incident.invoices.receipt_number}</bdi></strong>
                <p>{money(incident.invoices.net_amount_fils)} · {displayTime(incident.created_at)}</p>
                <span className="badge badge-issued">{incident.reason === "stock_exhausted" ? "نفاد المخزون" : "تعذّر الخدمة"}</span>
              </div>
              <InventoryAction action={{ incidentId: incident.id, receipt: incident.invoices.receipt_number }} />
            </li>)}
          </ul>
          {(page > 1 || incidents.hasMore) && <nav className="pager" aria-label="صفحات الاستحقاقات">
            {page > 1 && <Link className="button button-quiet" href={incidentHref(page - 1)}>السابق</Link>}
            <span>{page}</span>
            {incidents.hasMore && <Link className="button button-quiet" href={incidentHref(page + 1)}>التالي</Link>}
          </nav>}
        </section>}
      </InventoryFeedback>
      <div className="rate-panel">
        <div><span>البطاقات غير المستعملة</span><strong>{stats.unused.toLocaleString("ar-JO")}</strong></div>
        <div><span>معدل الاستبدال</span><strong dir="ltr">{stats.redemptionRate.toLocaleString("ar-JO")}٪</strong></div>
      </div>
    </>
  );
}

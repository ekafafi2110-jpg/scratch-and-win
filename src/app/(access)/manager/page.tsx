import Link from "next/link";
import { Activity, BellRing, CircleX, Clock3, Gauge, Gift, Ticket } from "lucide-react";
import { displayDate, displayNumber, displayPercent, displayTime, money } from "@/lib/manager/presentation";
import { getPendingIncidents } from "@/lib/manager/inventory";
import { CampaignPicker } from "@/components/manager/campaign-picker";
import { PageHeading } from "@/components/manager/page-heading";
import { tierNames } from "@/lib/manager/campaign";
import { getCampaigns, getDashboardInventory, getDashboardStats, pageManager } from "@/lib/manager/server";

export const metadata = { title: "لوحة التحكم | مساحة المدير" };

export default async function ManagerDashboard({ searchParams }: { searchParams: Promise<{ campaign?: string; incidents?: string }> }) {
  const { client, access } = await pageManager();
  const campaigns = await getCampaigns(client);
  const { campaign: requested, incidents: requestedPage } = await searchParams;
  const page = /^[1-9]\d{0,5}$/.test(requestedPage ?? "") ? Number(requestedPage) : 1;
  const campaign = campaigns.find(c => c.id === requested);
  const selected = campaign ? [campaign] : campaigns;
  const [stats, inventories, incidents] = await Promise.all([
    getDashboardStats(client, campaign?.id ?? null),
    Promise.all(selected.map(async item => ({ campaign: item, ...await getDashboardInventory(client, access, item.id) }))),
    campaign ? getPendingIncidents(client, campaign.id, page) : { rows: [], hasMore: false },
  ]);
  const incidentHref = (next: number) => {
    const query = new URLSearchParams({ campaign: campaign?.id ?? "", incidents: String(next) });
    return `/manager?${query}#pending-entitlements`;
  };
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
                        {item.older_available > 0 && <p>متاح من دورات سابقة {item.older_available}</p>}
                        {item.legacy_occupied > 0 && <p>خانات مشغولة ببطاقات استثنائية قديمة {item.legacy_occupied}</p>}
                        {item.state === "renewable" && <p>تُضاف دورة عند الإصدار المؤهل التالي.</p>}
                        {item.state === "stock_exhausted" && <p>الإصدار متوقف لهذه الفئة.</p>}
                        {alert && <span className="badge badge-expired">{alert}</span>}
                      </div>
                      <Link className="button button-quiet" href={`/manager/campaigns?campaign=${itemCampaign.id}&tab=distribution`}>توزيع الجوائز</Link>
                    </div>
                  );
                })}
              </section>
            ))}
            {campaign && <a className="button button-quiet" href="#pending-entitlements">عرض الاستحقاقات التاريخية</a>}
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
        {campaign && <section className="panel pending-entitlements" id="pending-entitlements">
          <div className="section-heading"><Ticket size={20} aria-hidden="true" /><h2>الاستحقاقات التاريخية غير المحسومة</h2></div>
          <p className="panel-note">{campaign.name} · للقراءة فقط، بانتظار قرار المالك.</p>
          {incidents.rows.length === 0 && <p className="panel-note">لا توجد سجلات تاريخية غير محسومة في هذه الصفحة.</p>}
          <ul className="pending-list">
            {incidents.rows.map(incident => <li key={incident.id}>
              <div>
                <strong>الفاتورة <bdi>{incident.invoices.receipt_number}</bdi></strong>
                <p>{money(incident.invoices.net_amount_fils)} · {displayTime(incident.created_at)}</p>
                <span className="badge badge-issued">{incident.reason === "stock_exhausted" ? "نفاد المخزون" : "تعذّر الخدمة"}</span>
              </div>
            </li>)}
          </ul>
          {(page > 1 || incidents.hasMore) && <nav className="pager" aria-label="صفحات الاستحقاقات">
            {page > 1 && <Link className="button button-quiet" href={incidentHref(page - 1)}>السابق</Link>}
            <span>{page}</span>
            {incidents.hasMore && <Link className="button button-quiet" href={incidentHref(page + 1)}>التالي</Link>}
          </nav>}
        </section>}
      <div className="rate-panel">
        <div><span>البطاقات غير المستعملة</span><strong>{displayNumber(stats.unused)}</strong></div>
        <div><span>معدل الاستبدال</span><strong dir="ltr">{displayPercent(stats.redemptionRate)}</strong></div>
      </div>
    </>
  );
}

import Link from "next/link";
import { CalendarClock, ChevronLeft, Plus, Settings2 } from "lucide-react";
import { CampaignEditor, type EditorTab } from "@/components/manager/campaign-editor";
import { PageHeading } from "@/components/manager/page-heading";
import { campaignHasEnded, campaignStatus } from "@/lib/manager/campaign";
import { campaignPeriod } from "@/lib/manager/presentation";
import { getCampaigns, getExceptionalIssueSetting, getWorkspace, pageManager } from "@/lib/manager/server";

export const metadata = { title: "الحملات" };

export default async function CampaignPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string; tab?: EditorTab; created?: string }>;
}) {
  const { client, access } = await pageManager();
  const campaigns = await getCampaigns(client);
  const { campaign: selected, tab, created } = await searchParams;
  const creating = selected === "new";
  const campaign = creating ? null : campaigns.find(item => item.id === selected) ?? null;
  const [workspace, exceptionalEnabled] = await Promise.all([
    campaign || creating ? getWorkspace(client, access, campaign?.id ?? null) : null,
    campaign ? getExceptionalIssueSetting(client, campaign.id) : null,
  ]);
  const initialTab = tab === "distribution" || tab === "prizes" ? tab : "settings";
  return (
    <>
      <PageHeading title="الحملات"
        description={creating || campaign ? "" : "تابع الحملات الحالية والسابقة والمجدولة."} icon={Settings2} />
      {created === "1" && <p className="notice notice-success" role="status">أُطلقت الحملة بنجاح.</p>}
      {!creating && !campaign && <section className="panel campaign-list" aria-label="جميع الحملات">
        {campaigns.map(item => <Link className="campaign-list-item" key={item.id}
          href={`/manager/campaigns?campaign=${item.id}`}>
          <div><strong>{item.name}</strong><span>{campaignPeriod(item.starts_at, item.ends_at)}</span></div>
          <span className="badge badge-issued">{campaignStatus(item)}</span>
          <ChevronLeft size={20} aria-hidden="true" />
        </Link>)}
        {campaigns.length === 0 && <p className="panel-note">لا توجد حملات بعد.</p>}
        <Link href="/manager/campaigns?campaign=new" className="button button-primary campaign-create">
          <Plus size={20} aria-hidden="true" /> إنشاء حملة جديدة
        </Link>
      </section>}
      {(creating || campaign) && <Link href="/manager/campaigns" className="button button-quiet campaign-back">
        <ChevronLeft size={18} aria-hidden="true" /> العودة إلى قائمة الحملات
      </Link>}
      {(creating || campaign) && <div className="panel campaign-selector">
        <div className="campaign-detail-title"><CalendarClock size={20} aria-hidden="true" />
          <strong>{creating ? "حملة جديدة" : campaign?.name}</strong>
          {creating && <span className="badge badge-issued">مسودة</span>}
          {!creating && campaign && <span className="badge badge-issued">{campaignStatus(campaign)}</span>}
        </div>
      </div>}
      {campaign && <p className="campaign-period">{campaignPeriod(campaign.starts_at, campaign.ends_at)}</p>}
      {workspace && <CampaignEditor key={`${campaign?.id ?? "new"}:${workspace.version}:${initialTab}`}
        campaign={campaign} workspace={workspace} initialTab={initialTab} exceptionalEnabled={exceptionalEnabled}
        ended={Boolean(campaign && campaignHasEnded(campaign))} />}
    </>
  );
}

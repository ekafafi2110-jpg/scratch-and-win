import Link from "next/link";
import { Plus, Settings2 } from "lucide-react";
import { CampaignPicker } from "@/components/manager/campaign-picker";
import { CampaignEditor, type EditorTab } from "@/components/manager/campaign-editor";
import { PageHeading } from "@/components/manager/page-heading";
import { currentCampaign } from "@/lib/manager/campaign";
import { campaignPeriod } from "@/lib/manager/presentation";
import { getCampaigns, getWorkspace, pageManager } from "@/lib/manager/server";

export const metadata = { title: "إعدادات الحملة" };

export default async function CampaignPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string; tab?: EditorTab }>;
}) {
  const { client } = await pageManager();
  const campaigns = await getCampaigns(client);
  const { campaign: selected, tab } = await searchParams;
  const current = currentCampaign(campaigns);
  const creating = selected === "new";
  const campaign = creating ? null : campaigns.find(item => item.id === selected) ?? current ?? null;
  const workspace = campaign || creating ? await getWorkspace(client, campaign?.id ?? null) : null;
  const initialTab = tab === "distribution" || tab === "settings" ? tab : creating ? "settings" : "prizes";
  return (
    <>
      <PageHeading title="الحملة الحالية" description={current?.name ?? "لا توجد حملة مفعّلة في الفترة الحالية."} icon={Settings2} />
      <div className="panel campaign-selector">
        {campaigns.length > 0 && <CampaignPicker campaigns={campaigns} selected={campaign?.id ?? ""}
          currentId={current?.id} />}
        <Link href="/manager/campaigns?campaign=new&tab=settings" className="button button-primary campaign-create">
          <Plus size={20} aria-hidden="true" /> إنشاء حملة جديدة
        </Link>
      </div>
      {campaign && <div className="panel campaign-summary">
        <div>
          <h2>{campaign.name}</h2>
          <p>{campaignPeriod(campaign.starts_at, campaign.ends_at)}</p>
        </div>
        <span className="badge badge-revealed">{campaign.cancelled_at ? "ملغاة نهائيًا"
          : campaign.issuance_paused ? "موقوفة مؤقتًا" : `الدفعة المنشورة ${workspace?.version || "—"}`}</span>
      </div>}
      {workspace && <CampaignEditor key={`${campaign?.id ?? "new"}:${workspace.version}:${initialTab}`}
        campaign={campaign} workspace={workspace} initialTab={initialTab} />}
    </>
  );
}

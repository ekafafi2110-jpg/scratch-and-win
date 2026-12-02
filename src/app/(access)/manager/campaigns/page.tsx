import Link from "next/link";
import { Plus, Settings2 } from "lucide-react";
import { CampaignEditor, type EditorTab } from "@/components/manager/campaign-editor";
import { PageHeading } from "@/components/manager/page-heading";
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
  const campaign = selected === "new" ? null : campaigns.find(item => item.id === selected) ?? campaigns[0] ?? null;
  const workspace = await getWorkspace(client, campaign?.id ?? null);
  const initialTab = tab === "distribution" || tab === "settings" ? tab : "prizes";
  return (
    <>
      <PageHeading title="إعدادات الحملة" description="تعريف الجوائز وتوزيع الدفعات وضبط شروط الحملة" icon={Settings2} />
      <div className="panel campaign-selector">
        {campaigns.length > 0 && <form action="/manager/campaigns" className="filter-form">
          <label>الحملة
            <select name="campaign" className="field" defaultValue={campaign?.id ?? "new"}>
              <option value="new">مسودة حملة جديدة</option>
              {campaigns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <button className="button button-quiet">فتح الحملة</button>
        </form>}
        <span className="badge badge-revealed">{campaign ? `الدفعة المنشورة ${workspace.version || "—"}` : "مسودة حملة جديدة"}</span>
        {campaign && <Link href="/manager/campaigns?campaign=new&tab=settings" className="button button-quiet">
          <Plus size={17} aria-hidden="true" /> حملة جديدة
        </Link>}
      </div>
      <CampaignEditor key={`${campaign?.id ?? "new"}:${workspace.version}:${initialTab}`}
        campaign={campaign} workspace={workspace} initialTab={initialTab} />
    </>
  );
}

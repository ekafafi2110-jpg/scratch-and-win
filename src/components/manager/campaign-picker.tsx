"use client";

import { useRouter } from "next/navigation";
import type { Campaign } from "@/lib/manager/campaign";

export function CampaignPicker({ campaigns, selected, currentId }: {
  campaigns: Campaign[]; selected: string; currentId?: string;
}) {
  const router = useRouter();
  return (
    <label>عرض حملة
      <select className="field" value={selected}
        onChange={event => router.push(`/manager/campaigns?campaign=${event.target.value}`)}>
        <option value="" disabled>اختر حملة</option>
        {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>
          {campaign.name}{campaign.id === currentId ? " · الحالية" : ""}
        </option>)}
      </select>
    </label>
  );
}

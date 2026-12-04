"use client";

export function CampaignPicker({ campaigns, selected }: { campaigns: { id: string; name: string }[]; selected: string }) {
  return <form action="/manager" className="filter-form dashboard-filter">
    <label>الحملة <select name="campaign" className="field" defaultValue={selected}
      onChange={event => event.currentTarget.form?.requestSubmit()}>
      <option value="">الكل</option>
      {campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
    </select></label>
    <button className="button button-quiet">عرض الإحصائيات</button>
  </form>;
}

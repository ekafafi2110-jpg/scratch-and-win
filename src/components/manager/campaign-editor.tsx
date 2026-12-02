"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gift, Layers, Settings2 } from "lucide-react";
import { canPublish, parseDraft, type Campaign, type CampaignDraft, type CampaignWorkspace, type Prize } from "@/lib/manager/campaign";
import { CampaignSettings } from "./campaign-settings";
import { Distribution } from "./distribution";
import { PrizeEditor } from "./prize-editor";
import { messageOf, sendManager } from "./request";

const tabs = [
  { id: "prizes", label: "تعريف الجوائز", icon: Gift },
  { id: "distribution", label: "توزيع الجوائز", icon: Layers },
  { id: "settings", label: "الإعدادات", icon: Settings2 },
] as const;

export type EditorTab = typeof tabs[number]["id"];
const endpoint = "/api/manager/campaigns";

export function CampaignEditor({ campaign, workspace, initialTab }: {
  campaign: Campaign | null; workspace: CampaignWorkspace; initialTab: EditorTab;
}) {
  const router = useRouter();
  const [tab, setTab] = useState(initialTab);
  const [draft, setDraft] = useState(workspace.content);
  const [revision, setRevision] = useState(workspace.revision);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(campaign?.issuance_paused ?? false);
  const [previews, setPreviews] = useState(workspace.imageUrls);
  const campaignId = campaign?.id ?? null;

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
      return true;
    } catch (cause) {
      setError(messageOf(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(content: CampaignDraft) {
    if (!parseDraft(content)) throw new Error("تحقق من القيم المطلوبة وحدود الأهلية والكميات والتنبيهات.");
    const result = await sendManager<{ revision: string }>(endpoint, {
      action: "save", campaignId, revision, version: workspace.version, content,
    });
    setDraft(content);
    setRevision(result.revision);
    return result.revision;
  }

  function savePrize(prize: Prize, preview?: string) {
    return run(async () => {
      const exists = draft.prizes.some(item => item.id === prize.id);
      const prizes = exists ? draft.prizes.map(item => item.id === prize.id ? prize : item) : [...draft.prizes, prize];
      await save({ ...draft, prizes });
      if (preview && prize.imagePath) {
        const path = prize.imagePath;
        setPreviews(current => ({ ...current, [path]: preview }));
      }
      setNotice("حُفظ تعريف الجائزة في المسودة.");
    });
  }

  function saveDraft() {
    return run(async () => {
      await save(draft);
      setNotice("حُفظت مسودة الحملة.");
    });
  }

  function publish() {
    return run(async () => {
      if (!canPublish(draft)) throw new Error("راجع كميات توزيع الجوائز قبل النشر.");
      const saved = await save(draft);
      const result = await sendManager<{ campaign_id: string; version: number }>(endpoint, {
        action: "publish", campaignId, revision: saved,
      });
      setNotice(`تم نشر الدفعة ${result.version}.`);
      const destination = `/manager/campaigns?campaign=${result.campaign_id}&tab=distribution`;
      router.replace(destination);
      router.refresh();
    });
  }

  async function changePause(reason: string) {
    return run(async () => {
      await sendManager(endpoint, { action: "pause", campaignId, paused: !paused, reason });
      setPaused(!paused);
      setNotice(paused ? "استؤنف إصدار البطاقات." : "أُوقف إصدار البطاقات.");
    });
  }

  return (
    <div aria-busy={busy}>
      <nav className="segmented campaign-tabs" aria-label="أقسام إعدادات الحملة">
        {tabs.map(({ id, label, icon: Icon }) =>
          <button type="button" key={id} disabled={busy} aria-pressed={tab === id} onClick={() => setTab(id)}>
            <Icon size={19} aria-hidden="true" /> {label}
          </button>)}
      </nav>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <fieldset disabled={busy} className="editor-fields">
        <legend className="sr-only">إعدادات الحملة</legend>
        {tab === "prizes" && <PrizeEditor prizes={draft.prizes} previews={previews} savePrize={savePrize} />}
        {tab === "distribution" && <Distribution draft={draft} onChange={setDraft} save={saveDraft} publish={publish}
          version={workspace.version} />}
        {tab === "settings" && <CampaignSettings value={draft.settings}
          onChange={settings => setDraft({ ...draft, settings })} save={saveDraft}
          published={campaign !== null} paused={paused} changePause={changePause} />}
      </fieldset>
    </div>
  );
}

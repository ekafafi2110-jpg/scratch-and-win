"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Gift, Layers, Settings2 } from "lucide-react";
import { canPublish, parseDraft, parseSettings, type Campaign, type CampaignDraft, type CampaignWorkspace, type Prize } from "@/lib/manager/campaign";
import { CampaignSettings } from "./campaign-settings";
import { Distribution } from "./distribution";
import { PrizeEditor } from "./prize-editor";
import { messageOf, sendManager } from "./request";
import { InfoTip } from "./info-tip";

const tabs = [
  { id: "settings", label: "الإعدادات", icon: Settings2 },
  { id: "prizes", label: "تعريف الجوائز", icon: Gift },
  { id: "distribution", label: "توزيع الجوائز", icon: Layers },
] as const;

export type IssuanceAction = "pause" | "resume" | "cancel";

export type EditorTab = typeof tabs[number]["id"];
const endpoint = "/api/manager/campaigns";

export function CampaignEditor({ campaign, workspace, initialTab, ended, exceptionalEnabled }: {
  campaign: Campaign | null; workspace: CampaignWorkspace; initialTab: EditorTab; ended: boolean; exceptionalEnabled: boolean | null;
}) {
  const router = useRouter();
  const selection = useSearchParams().get("campaign");
  const published = workspace.version > 0;
  const [exceptional, setExceptional] = useState(exceptionalEnabled);
  const [tab, setTab] = useState(published && initialTab === "prizes" ? "settings" : initialTab);
  const [draft, setDraft] = useState(workspace.content);
  const [revision, setRevision] = useState(workspace.revision);
  const [policyId, setPolicyId] = useState(workspace.policyId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(campaign?.issuance_paused ?? false);
  const [cancelled, setCancelled] = useState(Boolean(campaign?.cancelled_at));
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

  function saveSettings() {
    if (!published) return saveDraft();
    return run(async () => {
      if (!parseSettings(draft.settings)) throw new Error("تحقق من حدود الأهلية وإعدادات التجديد.");
      const updated = await sendManager<{ policyId: number }>(endpoint, {
        action: "settings", campaignId, policyId, settings: draft.settings,
      });
      setPolicyId(updated.policyId);
      setNotice("حُفظت الإعدادات للإصدارات المقبلة.");
      router.refresh();
    });
  }

  function changeExceptional(enabled: boolean) {
    return run(async () => {
      await sendManager(endpoint, { action: "exceptional", campaignId, enabled });
      setExceptional(enabled);
      setNotice("حُفظ إعداد الإصدار الاستثنائي.");
      router.refresh();
    });
  }

  function publish() {
    return run(async () => {
      if (!canPublish(draft)) throw new Error("راجع كميات توزيع الجوائز قبل النشر.");
      const saved = await save(draft);
      const result = await sendManager<{ campaign_id: string; version: number }>(endpoint, {
        action: "publish", campaignId, revision: saved,
      });
      setNotice("تم إطلاق الحملة.");
      const destination = campaignId ? `/manager/campaigns?campaign=${result.campaign_id}` : "/manager/campaigns?created=1";
      router.replace(destination);
      router.refresh();
    });
  }

  function continueFromSettings() {
    return run(async () => {
      await save(draft);
      setTab("prizes");
    });
  }

  function continueFromPrizes() {
    return run(async () => {
      if (draft.prizes.length === 0) throw new Error("أضف جائزة واحدة على الأقل قبل متابعة التوزيع.");
      await save(draft);
      setTab("distribution");
    });
  }

  function changeIssuance(action: IssuanceAction, reason: string) {
    return run(async () => {
      if (action === "cancel") {
        await sendManager(endpoint, { action, campaignId, reason });
        setCancelled(true);
        setPaused(true);
        setNotice("أُلغيت الحملة نهائيًا.");
      } else {
        await sendManager(endpoint, { action: "pause", campaignId, paused: action === "pause", reason });
        setPaused(action === "pause");
        setNotice(action === "pause" ? "أُوقف الإصدار مؤقتًا." : "استؤنف إصدار البطاقات.");
      }
      if (selection !== campaignId) router.replace(`/manager/campaigns?campaign=${campaignId}&tab=settings`);
      else router.refresh();
    });
  }

  return (
    <div aria-busy={busy}>
      <nav className="segmented campaign-tabs" aria-label="خطوات الحملة">
        {tabs.filter(item => !published || item.id !== "prizes").map(({ id, label, icon: Icon }) =>
          <button type="button" key={id} disabled={busy} aria-pressed={tab === id} onClick={() => setTab(id)}>
            <Icon size={19} aria-hidden="true" /> {label}
          </button>)}
      </nav>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <fieldset disabled={busy} className="editor-fields">
        <legend className="sr-only">إعدادات الحملة</legend>
        {tab === "prizes" && <PrizeEditor prizes={draft.prizes} previews={previews} savePrize={savePrize}
          continueNext={continueFromPrizes} />}
        {tab === "distribution" && <Distribution draft={draft} onChange={setDraft} save={saveDraft} publish={publish}
          published={published} />}
        {tab === "settings" && <CampaignSettings value={draft.settings}
          onChange={settings => setDraft({ ...draft, settings })} save={saveSettings} continueNext={continueFromSettings}
          published={published} paused={paused} cancelled={cancelled} ended={ended} changeIssuance={changeIssuance} />}
        {tab === "settings" && published && (
          <section className="panel mt-3">
            <div className="section-heading"><h2>السماح بالإصدار الاستثنائي</h2>
              <InfoTip label="الإصدار الاستثنائي">يتيح إصدار جائزة إضافية عند ثبوت أهلية فاتورة سابقة وعدم توفر مخزونها العادي. لا يغيّر المخزون أو عدّاد التجديد، ويظل متوقفًا ما لم يفعّله المدير.</InfoTip>
            </div>
            {exceptional === null ? <p className="panel-note">هذه الميزة قيد التهيئة.</p> : (
              <>
                <label className="check switch-row"><input type="checkbox" role="switch" checked={exceptional}
                  onChange={event => void changeExceptional(event.target.checked)} /> تفعيل الإصدار الاستثنائي للفواتير السابقة</label>
              </>
            )}
          </section>
        )}
      </fieldset>
    </div>
  );
}

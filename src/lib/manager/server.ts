import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import { actorArgs, pageCookies, requireManager, serviceClient } from "@/lib/auth/server";
import { HttpProblem, problem } from "@/lib/auth/http";
import { isAccountId } from "@/lib/auth/inputs";
import { canPublish, newDraft, parseDraft, parseSettings, textValue, type Campaign, type CampaignDraft, type CampaignWorkspace,
  type Settings, type Tier } from "./campaign";
import type { Ledger, ledgerFilters } from "./report";

export const pageManager = cache(async () => {
  try {
    return await requireManager(await pageCookies());
  } catch (error) {
    if (error instanceof HttpProblem && (error.status === 401 || error.status === 403)) redirect("/");
    throw error;
  }
});

export type ManagerClient = Awaited<ReturnType<typeof requireManager>>["client"];
type PurchaseStats = {
  issued: number; redeemed: number; unused: number; pending: number; closed: number; exceptional: number;
  redemptionRate: number; activity: { day: string; issued: number }[];
};
type Stock = {
  tier: Tier;
  cycle_no: number;
  quantity: number;
  issued: number;
  remaining: number;
  older_available: number;
  legacy_occupied: number;
  renewals_done: number;
  renewal_limit: number | null;
  renewals_remaining: number | null;
  total_issued: number;
  renewal_enabled: boolean;
  may_renew: boolean;
  state: "available" | "renewable" | "stock_exhausted" | "unscheduled" | "scheduled" | "paused" | "ended" | "cancelled";
};
type ActiveSettings = Omit<Settings, "name" | "startsAt" | "endsAt"> & { policyId: number | null };
type Alert = { tier: Tier; kind: "stock_warning" | "stock_critical" | "stock_exhausted" };

const campaignFields = "id,name,starts_at,ends_at,issuance_paused,cancelled_at";

export async function getCampaigns(client: ManagerClient) {
  const { data, error } = await client.from("campaigns").select(campaignFields)
    .order("created_at", { ascending: false }).order("id").returns<Campaign[]>();
  if (error) managerProblem(error.code);
  return data;
}

export async function getDashboardCampaigns(client: ManagerClient) {
  const { data, error } = await client.from("campaigns")
    .select(`${campaignFields},campaign_versions(id)`)
    .order("created_at", { ascending: false }).order("id")
    .order("version", { ascending: false, referencedTable: "campaign_versions" })
    .limit(1, { referencedTable: "campaign_versions" })
    .returns<Array<Campaign & { campaign_versions: Array<{ id: string }> }>>();
  if (error) managerProblem(error.code);
  return data.map(({ campaign_versions, ...campaign }) => ({
    campaign, latestVersionId: campaign_versions[0]?.id ?? null,
  }));
}

export async function getExceptionalIssueSetting(client: ManagerClient, campaignId: string) {
  const { data, error } = await client.from("campaigns").select("allow_exceptional_issue")
    .eq("id", campaignId).single<{ allow_exceptional_issue: boolean }>();
  if (error?.code === "42703" || error?.code === "PGRST204") return null;
  if (error) managerProblem(error.code);
  return data.allow_exceptional_issue;
}

export async function getDashboardStats(client: ManagerClient, campaignId: string | null) {
  const { data, error } = await client.rpc("scr05c_dashboard", { p_campaign: campaignId }).single<PurchaseStats>();
  if (error) managerProblem(error.code);
  return data;
}

export async function getDashboardInventory(client: ManagerClient, access: Awaited<ReturnType<typeof requireManager>>["access"],
  campaignId: string, latestVersionId: string | null) {
  if (!latestVersionId) return { stock: [], alerts: [] };
  const [stock, alerts] = await Promise.all([
    serviceClient().rpc("scr05a_inventory", { ...actorArgs(access), p_campaign: campaignId }),
    client.from("alerts").select("tier,kind").eq("campaign_version_id", latestVersionId)
      .is("resolved_at", null).in("kind", ["stock_warning", "stock_critical", "stock_exhausted"]).returns<Alert[]>(),
  ]);
  if (stock.error || alerts.error) managerProblem(stock.error?.code ?? alerts.error?.code);
  return { stock: Array.isArray(stock.data) ? stock.data as Stock[] : [], alerts: alerts.data ?? [] };
}

export async function getWorkspace(client: ManagerClient, access: Awaited<ReturnType<typeof requireManager>>["access"],
  campaignId: string | null): Promise<CampaignWorkspace> {
  const [draft, seed, active] = await Promise.all([
    client.from("campaign_drafts").select("revision,base_version,content").eq("draft_key", campaignId ?? "new")
      .maybeSingle<{ revision: string; base_version: number; content: CampaignDraft }>(),
    campaignId ? client.rpc("scr04_campaign_seed", { p_campaign: campaignId }).maybeSingle<{
      version: number; content: CampaignDraft;
    }>() : null,
    campaignId ? serviceClient().rpc("scr05a_settings", {
      ...actorArgs(access), p_campaign: campaignId,
    }).maybeSingle<ActiveSettings>() : null,
  ]);
  if (draft.error || seed?.error || active?.error) managerProblem(draft.error?.code ?? seed?.error?.code ?? active?.error?.code);
  if (campaignId && !seed?.data) notFound();
  const version = seed?.data?.version ?? 0;
  const content = seed?.data && version > 0 ? seed.data.content : parseDraft(draft.data?.content) ?? seed?.data?.content ?? newDraft;
  const legacyReserveDraft = version === 0 && content.allocations.some(row => row.reserveQuantity > 0);
  const allocations = content.allocations.filter(row => row.quantity > 0 || (version === 0 && row.reserveQuantity === 0)).map(row => ({ ...row, reserveQuantity: 0 }));
  const paths = version > 0 ? [] : [...new Set(content.prizes.flatMap(prize => prize.imagePath ? [prize.imagePath] : []))];
  const images = paths.length > 0 ? await client.storage.from("prize-images").createSignedUrls(paths, 3600) : null;
  const imageUrls = Object.fromEntries((images?.data ?? []).flatMap(item =>
    item.signedUrl && item.path ? [[item.path, item.signedUrl]] : []));
  const { policyId, ...settings } = active?.data ?? { policyId: null };
  return { content: { ...content, allocations, settings: { ...newDraft.settings, ...content.settings, ...settings } },
    version, revision: draft.data?.revision ?? null, policyId, legacyReserveDraft, imageUrls };
}

export function managerProblem(code?: string): never {
  if (code === "42501") problem(403, "manager_required");
  if (code === "23P01") problem(409, "campaign_schedule_conflict");
  if (code === "55000") problem(409, "campaign_cancelled");
  if (code === "40001") problem(409, "draft_conflict");
  if (code === "P0002") problem(404, "campaign_not_found");
  if (code === "22023" || code === "23514" || code === "22007" || code === "22008") problem(400, "invalid_campaign");
  return problem(502, "manager_unavailable");
}

export async function campaignMutation(input: unknown) {
  const { client, access } = await requireManager();
  if (!input || typeof input !== "object" || Array.isArray(input)) problem(400, "invalid_campaign");
  const data = input as Record<string, unknown>;
  if (data.campaignId !== null && (typeof data.campaignId !== "string" || !isAccountId(data.campaignId))) {
    problem(400, "invalid_campaign");
  }
  const actor = { ...actorArgs(access), p_campaign: data.campaignId };
  if (data.action === "cancel") {
    const reason = textValue(data.reason, 300);
    if (!data.campaignId || !reason) problem(400, "invalid_campaign");
    const { error } = await serviceClient().rpc("scr04_cancel_campaign", { ...actor, p_reason: reason });
    if (error) managerProblem(error.code);
    return;
  }
  if (data.action === "pause") {
    const reason = textValue(data.reason, 300);
    if (!data.campaignId || typeof data.paused !== "boolean" || !reason) problem(400, "invalid_campaign");
    const { error } = await serviceClient().rpc("scr03_pause_campaign", { ...actor, p_paused: data.paused, p_reason: reason });
    if (error) managerProblem(error.code);
    return;
  }

  if (data.action === "exceptional") {
    if (!data.campaignId || typeof data.enabled !== "boolean") problem(400, "invalid_campaign");
    const { error } = await serviceClient().rpc("scr05b_set_exceptional", { ...actor, p_enabled: data.enabled });
    if (error?.code === "PGRST202" || error?.code === "42883") problem(503, "previous_feature_unavailable");
    if (error) managerProblem(error.code);
    return;
  }

  if (data.action === "settings") {
    const settings = parseSettings(data.settings);
    const policy = data.policyId;
    if (!data.campaignId || !settings
      || (policy !== null && (typeof policy !== "number" || !Number.isSafeInteger(policy) || policy < 1))) {
      problem(400, "invalid_campaign");
    }
    const { data: updated, error } = await serviceClient().rpc("scr05a_settings", {
      ...actor, p_expected_policy: policy, p_rules: {
        standard_minimum_fils: settings.standardMinimumFils, premium_minimum_fils: settings.premiumMinimumFils,
        scratch_valid_for_seconds: settings.scratchSeconds, stock_warning_percent: settings.warningPercent,
        stock_critical_percent: settings.criticalPercent, renewal_enabled: settings.renewalEnabled, renewal_limit: settings.renewalLimit,
      },
    }).maybeSingle<ActiveSettings>();
    if (error?.code === "55000") problem(409, "campaign_settings_closed");
    if (error) managerProblem(error.code);
    if (!updated) problem(404, "campaign_not_found");
    return updated;
  }

  if (data.revision !== null && (typeof data.revision !== "string" || !isAccountId(data.revision))) {
    problem(400, "invalid_campaign");
  }
  const revision = { ...actor, p_revision: data.revision };
  if (data.action === "save") {
    const content = parseDraft(data.content);
    if (!content || typeof data.version !== "number" || !Number.isSafeInteger(data.version)
      || data.version < 0 || data.version > 2147483647) problem(400, "invalid_campaign");
    const { data: saved, error } = await serviceClient().rpc("scr04_save_draft", {
      ...revision, p_base_version: data.version, p_content: content,
    });
    if (error) managerProblem(error.code);
    return { revision: saved };
  }
  if (data.action === "publish" && typeof data.revision === "string") {
    const { data: draft, error } = await client.from("campaign_drafts").select("revision,content")
      .eq("draft_key", data.campaignId ?? "new").maybeSingle<{ revision: string; content: unknown }>();
    if (error) managerProblem(error.code);
    if (!draft || draft.revision !== data.revision) problem(409, "draft_conflict");
    const content = parseDraft(draft.content);
    if (!content || !canPublish(content)) problem(400, "invalid_allocation");
    const { data: published, error: publishError } = await serviceClient().rpc("scr04_publish_draft", revision);
    if (publishError) managerProblem(publishError.code);
    return published;
  }

  return problem(400, "invalid_campaign");
}

export async function getLedger(client: ManagerClient, filters: ReturnType<typeof ledgerFilters>, offset: number, limit: number, asOf?: string) {
  const { data, error } = await client.rpc("scr05c_ledger", {
    p_mode: filters.mode, p_from: filters.from, p_to: filters.to,
    p_search: filters.search, p_offset: offset, p_limit: limit,
    p_campaign: filters.campaign, p_card_status: filters.status, p_issue_class: filters.issueClass,
    ...(asOf && { p_as_of: asOf }),
  }).single<Ledger>();
  if (error) managerProblem(error.code);
  return data;
}

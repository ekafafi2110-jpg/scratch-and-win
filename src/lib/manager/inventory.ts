import "server-only";

import { problem } from "@/lib/auth/http";
import { isAccountId } from "@/lib/auth/inputs";
import { actorArgs, requireManager, serviceClient } from "@/lib/auth/server";
import { textValue } from "./campaign";
import { managerProblem, type ManagerClient } from "./server";

export type PendingIncident = {
  id: string;
  reason: "stock_exhausted" | "service_unavailable";
  created_at: string;
  invoices: { receipt_number: string; net_amount_fils: number };
};

const pageSize = 10;

export async function getPendingIncidents(client: ManagerClient, campaignId: string, page: number) {
  const start = (page - 1) * pageSize;
  const { data, error } = await client.from("entitlement_incidents")
    .select("id,reason,created_at,invoices!inner(receipt_number,net_amount_fils)")
    .is("resolved_at", null).eq("invoices.campaign_id", campaignId)
    .order("created_at").order("id").range(start, start + pageSize).returns<PendingIncident[]>();
  if (error) managerProblem(error.code);
  return { rows: data.slice(0, pageSize), hasMore: data.length > pageSize };
}

export async function inventoryMutation(input: unknown) {
  const { access } = await requireManager();
  if (!input || typeof input !== "object" || Array.isArray(input)) problem(400, "invalid_inventory");
  const data = input as Record<string, unknown>;
  const actor = actorArgs(access);
  if (data.action === "release") {
    const reason = textValue(data.reason, 300);
    if (typeof data.versionId !== "string" || !isAccountId(data.versionId)
      || (data.tier !== "standard" && data.tier !== "premium") || !reason) problem(400, "invalid_inventory");
    const { data: result, error } = await serviceClient().rpc("scr03_release_reserve", {
      ...actor, p_version: data.versionId, p_tier: data.tier, p_reason: reason,
    }).single<{ released: number }>();
    if (error) inventoryProblem(error.code);
    return { released: result.released };
  }
  if (data.action === "settle") {
    if (typeof data.incidentId !== "string" || !isAccountId(data.incidentId)) problem(400, "invalid_inventory");
    const { data: result, error } = await serviceClient().rpc("scr03_settle_incident", {
      ...actor, p_incident: data.incidentId,
    }).single<{ status: "issued" | "already_settled" | "stock_exhausted" }>();
    if (error) inventoryProblem(error.code);
    if (result.status === "stock_exhausted") problem(409, "incident_stock_exhausted");
    return { status: result.status };
  }
  return problem(400, "invalid_inventory");
}

function inventoryProblem(code: string): never {
  if (code === "P0002") problem(404, "inventory_record_not_found");
  if (code === "22023") problem(400, "invalid_inventory");
  return managerProblem(code);
}

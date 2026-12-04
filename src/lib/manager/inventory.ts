import "server-only";

import { problem } from "@/lib/auth/http";
import { requireManager } from "@/lib/auth/server";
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
  await requireManager();
  if (!input || typeof input !== "object" || Array.isArray(input)) problem(400, "invalid_inventory");
  const { action } = input as Record<string, unknown>;
  if (action === "release" || action === "settle") problem(409, "inventory_workflow_retired");
  return problem(400, "invalid_inventory");
}

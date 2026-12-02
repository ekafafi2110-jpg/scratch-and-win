import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyManager({ manager, managerDb, employee, anonymous }) {
  const path = "/api/manager/campaigns";
  const exportPath = "/api/manager/ledger/export";
  const save = (client, status, body) => client.call(path, status, { method: "POST", body });
  const prizeId = randomUUID();
  const content = {
    settings: {
      name: "حملة اختبار الإدارة", startsAt: null, endsAt: null,
      standardMinimumFils: 5010, premiumMinimumFils: 10000, scratchSeconds: 86400,
      warningPercent: 20, criticalPercent: 10, releaseUnrevealedStock: true,
    },
    prizes: [{ id: prizeId, name: "قسيمة", kind: "voucher", valueFils: 1255,
      discountBasisPoints: null, costFils: null, imagePath: null }],
    counts: { standard: 3, premium: 1 },
    allocations: [
      { prizeId, tier: "standard", quantity: 2, reserveQuantity: 1 },
      { prizeId, tier: "premium", quantity: 1, reserveQuantity: 0 },
    ],
  };
  const initial = { campaignId: null, revision: null, version: 0, content, action: "save" };
  await save(anonymous, 401, initial);
  await save(employee, 403, initial);
  await employee.call("/manager/campaigns", 307, { redirectTo: "/employee" });
  await employee.call(exportPath, 403);
  await anonymous.call("/manager/ledger", 307, { redirectTo: "/login" });
  await manager.call("/manager/staff", 200, { pageTitle: "إدارة الموظفين" });
  await manager.call("/manager/campaigns", 200, { pageTitle: "إعدادات الحملة" });

  const draft = await save(manager, 200, initial);
  const conflicting = await save(manager, 409, initial);
  assert.equal(conflicting.error, "draft_conflict");
  const invalid = await save(manager, 400, { action: "publish", campaignId: null, revision: draft.revision });
  assert.equal(invalid.error, "invalid_allocation");
  const saved = await save(manager, 200, { ...initial, revision: draft.revision,
    content: { ...content, counts: { standard: 2, premium: 1 } } });
  const batch = await save(manager, 200, { action: "publish", campaignId: null, revision: saved.revision });
  assert.equal(batch.version, 1);
  await save(manager, 409, { action: "publish", campaignId: null, revision: saved.revision });
  await verifyInventory({ manager, managerDb, employee, anonymous, batch });
  await save(manager, 204, { action: "pause", campaignId: batch.campaign_id, paused: true, reason: "اختبار" });
  const { data: campaign, error: lookupError } = await managerDb.from("campaigns").select("issuance_paused")
    .eq("id", batch.campaign_id).single();
  assert.ok(!lookupError && campaign.issuance_paused);
  await manager.call(`/manager?campaign=${batch.campaign_id}`, 200, { pageTitle: "تنبيهات المخزون" });
  await manager.call(`/manager/campaigns?campaign=${batch.campaign_id}`, 200, { pageTitle: content.settings.name });
  await manager.call("/manager/ledger?mode=redemptions&q=FLOW-CHECKOUT", 200, { pageTitle: "FLOW-CHECKOUT" });
  await manager.call(`${exportPath}?mode=redemptions&q=FLOW-CHECKOUT`, 200, { xlsx: true });
  console.log("PASS: manager routes, stale drafts, matched distribution, campaign pause, real ledger and XLSX export.");
}

async function verifyInventory({ manager, managerDb, employee, anonymous, batch }) {
  const path = "/api/manager/inventory";
  const post = (client, status, body, options = {}) => client.call(path, status, { method: "POST", body, ...options });
  const release = { action: "release", versionId: batch.version_id, tier: "standard", reason: "  اختبار تحرير الاحتياطي  " };
  await post(anonymous, 401, release);
  await post(employee, 403, release);
  await post(manager, 403, release, { rejectOrigin: true });
  await post(manager, 400, { ...release, reason: " " });

  const issue = (receiptNumber, status = 200) => manager.call("/api/scratch/issue", status, {
    method: "POST", body: { campaignId: batch.campaign_id, receiptNumber, netAmountFils: 5010 },
  });
  await issue("MANAGER-STOCK-1", 428);
  assert.equal((await issue("MANAGER-STOCK-1")).status, "issued");
  assert.equal((await issue("MANAGER-STOCK-2")).status, "issued");
  const pending = await issue("MANAGER-STOCK-3");
  assert.equal(pending.status, "stock_exhausted");
  const settle = { action: "settle", incidentId: pending.incident_id };
  await post(employee, 403, settle);
  const unavailable = await post(manager, 409, settle);
  assert.equal(unavailable.error, "incident_stock_exhausted");
  await manager.call(`/manager?campaign=${batch.campaign_id}`, 200, { pageTitle: "MANAGER-STOCK-3" });

  assert.deepEqual(await post(manager, 200, release), { released: 1 });
  assert.deepEqual(await post(manager, 200, release), { released: 0 });
  assert.deepEqual(await post(manager, 200, settle), { status: "issued" });
  assert.deepEqual(await post(manager, 200, settle), { status: "already_settled" });
  const { userId } = await manager.call("/api/auth/session", 200);
  const { data, error } = await managerDb.from("audit_events").select("actor_id,action,details")
    .in("action", ["stock.reserve_released", "entitlement.settled"]);
  assert.ok(!error);
  const releases = data.filter(event => event.details.version_id === batch.version_id);
  const settlements = data.filter(event => event.details.incident_id === pending.incident_id);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].actor_id, userId);
  assert.deepEqual(releases[0].details, {
    version_id: batch.version_id, tier: "standard", quantity: 1, reason: release.reason.trim(),
  });
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].actor_id, userId);
  assert.ok(settlements[0].details.card_id);
  console.log("PASS: manager-only reserve release and settlement, depleted stock, retries, and SCR-03 audit records.");
}

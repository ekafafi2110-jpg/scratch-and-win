import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyManager({ admin, actor, manager, managerDb, employee, anonymous }) {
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
      { prizeId, tier: "standard", quantity: 2, reserveQuantity: 0 },
      { prizeId, tier: "premium", quantity: 1, reserveQuantity: 0 },
    ],
  };
  const initial = { campaignId: null, revision: null, version: 0, content, action: "save" };
  await save(anonymous, 401, initial);
  await save(employee, 403, initial);
  await employee.call("/manager/campaigns", 307, { redirectTo: "/employee" });
  await employee.call(exportPath, 403);
  await employee.call("/api/manager/ledger", 403);
  await anonymous.call("/api/manager/ledger", 401);
  const invalidLedger = await manager.call("/api/manager/ledger?period=range&from=2026-03-03&to=2026-03-01", 400);
  assert.equal(invalidLedger.error, "invalid_date_range");
  await anonymous.call("/manager/ledger", 307, { redirectTo: "/login" });
  await manager.call("/manager/staff", 200, { pageTitle: "إدارة الموظفين" });
  await manager.call("/manager/campaigns", 200, { pageTitle: "الحملات" });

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
  const campaignId = batch.campaign_id;
  const cancel = { action: "cancel", campaignId, reason: "  إغلاق الحملة التجريبية  " };
  const pause = { action: "pause", campaignId, paused: true, reason: "اختبار الإيقاف المؤقت" };
  const resume = { ...pause, paused: false, reason: "اختبار الاستئناف" };
  await manager.call("/manager/campaigns", 200, { pageTitle: content.settings.name });

  const replacement = await save(manager, 200, { ...initial, content: {
    ...content, settings: { ...content.settings, name: "حملة بديلة" }, counts: { standard: 2, premium: 1 },
  } });
  const publishReplacement = { action: "publish", campaignId: null, revision: replacement.revision };
  assert.equal((await save(manager, 409, publishReplacement)).error, "campaign_schedule_conflict");

  let activeReplacement;
  await save(employee, 403, cancel);
  await save(manager, 400, { ...cancel, reason: " " });
  await verifyInventory({ manager, managerDb, admin, actor, employee, anonymous, batch, settings: content.settings, changeIssuance: async () => {
    await save(manager, 204, pause);
    await save(manager, 204, resume);
    await save(manager, 204, pause);

    const outcomes = await Promise.all([
      save(manager, [200, 409], publishReplacement),
      save(manager, [204, 409], resume),
    ]);
    const [published, resumed] = outcomes;
    assert.equal(outcomes.filter(result => result?.error === "campaign_schedule_conflict").length, 1);
    if (resumed === null) {
      assert.equal(published.error, "campaign_schedule_conflict");
      await save(manager, 204, pause);
      activeReplacement = await save(manager, 200, publishReplacement);
    } else {
      assert.equal(resumed.error, "campaign_schedule_conflict");
      assert.equal(published.version, 1);
      activeReplacement = published;
    }

    await save(manager, 204, cancel);
    await save(manager, 204, cancel);
    assert.equal((await save(manager, 409, resume)).error, "campaign_cancelled");
    const { data: campaign, error: lookupError } = await managerDb.from("campaigns")
      .select("issuance_paused,cancelled_at").eq("id", campaignId).single();
    assert.ok(!lookupError && campaign.issuance_paused && campaign.cancelled_at);
    const { data: audit, error: auditError } = await managerDb.from("audit_events").select("actor_id,details")
      .eq("action", "campaign.issuance_changed").eq("details->>campaign_id", campaignId);
    assert.ok(!auditError);
    assert.ok(audit.some(event => event.actor_id === actor.p_actor && event.details.paused === false
      && event.details.reason === resume.reason));
    const cancellation = audit.filter(event => event.details.cancelled);
    assert.equal(cancellation.length, 1);
    assert.equal(cancellation[0].actor_id, actor.p_actor);
    assert.equal(cancellation[0].details.reason, cancel.reason.trim());

    const { error } = await admin.rpc("scr03_publish_version", {
      ...actor, p_campaign: campaignId, p_name: null, p_starts_at: null, p_ends_at: null,
      p_prizes: [{ tier: "standard", name: "Voucher", kind: "voucher", value_fils: 1000, quantity: 1 }],
    });
    assert.equal(error?.code, "55000");
  } });
  await manager.call(`/manager?campaign=${batch.campaign_id}`, 200, { pageTitle: "تنبيهات المخزون" });
  // Verify the embedded version lookup against real PostgREST, including an empty left-side relation.
  const unpublished = await admin.from("campaigns").insert({ name: "حملة بلا نسخة", issuance_paused: true }).select("id").single();
  assert.ifError(unpublished.error);
  const allCampaigns = await manager.call("/manager", 200, { pageTitle: "حملة بلا نسخة" });
  assert.ok(allCampaigns.includes(content.settings.name));
  assert.ok(allCampaigns.includes("حملة بديلة"));
  const unpublishedOnly = await manager.call(`/manager?campaign=${unpublished.data.id}`, 200, {
    pageTitle: "يظهر المخزون بعد اعتماد توزيع الجوائز",
  });
  assert.ok(!unpublishedOnly.includes(`aria-label="${content.settings.name}"`));
  const versions = await admin.from("campaign_versions").insert([1, 2].map(version => ({
    campaign_id: unpublished.data.id, version, scratch_valid_for_seconds: 3600,
  }))).select("id,version");
  assert.ifError(versions.error);
  const embedded = await managerDb.from("campaigns").select("campaign_versions(id)")
    .eq("id", unpublished.data.id).order("version", { ascending: false, referencedTable: "campaign_versions" })
    .limit(1, { referencedTable: "campaign_versions" }).single();
  assert.ifError(embedded.error);
  assert.deepEqual(embedded.data.campaign_versions, [{ id: versions.data.find(version => version.version === 2).id }]);
  await employee.call("/manager", 307, { redirectTo: "/employee" });
  await anonymous.call("/manager", 307, { redirectTo: "/login" });
  await manager.call(`/manager/campaigns?campaign=${batch.campaign_id}`, 200, { pageTitle: content.settings.name });
  await manager.call("/manager/ledger?mode=redemptions&q=FLOW-CHECKOUT", 200, { pageTitle: "FLOW-CHECKOUT" });
  await manager.call(`${exportPath}?mode=redemptions&q=FLOW-CHECKOUT`, 200, { xlsx: true });
  await save(manager, 204, { ...pause, campaignId: activeReplacement.campaign_id });
  console.log("PASS: manager routes, stale drafts, matched distribution, campaign pause, concurrent publish vs resume, permanent cancellation, real ledger and XLSX export.");
}

async function verifyInventory({ manager, managerDb, admin, actor, employee, anonymous, batch, settings, changeIssuance }) {
  const path = "/api/manager/inventory";
  const post = (client, status, body, options = {}) => client.call(path, status, { method: "POST", body, ...options });
  const release = { action: "release", versionId: batch.version_id, tier: "standard", reason: "  اختبار تحرير الاحتياطي  " };
  await post(anonymous, 401, release);
  await post(employee, 403, release);
  await post(manager, 403, release, { rejectOrigin: true });
  assert.equal((await post(manager, 409, release)).error, "inventory_workflow_retired");

  const issue = (receiptNumber, status = 200) => manager.call("/api/scratch/issue", status, {
    method: "POST", body: { campaignId: batch.campaign_id, receiptNumber, netAmountFils: 5010 },
  });
  await issue("MANAGER-STOCK-1", 428);
  const issued = await issue("MANAGER-STOCK-1");
  assert.equal(issued.status, "issued");
  assert.equal((await issue("MANAGER-STOCK-2")).status, "issued");
  const refused = await issue("MANAGER-STOCK-3");
  assert.equal(refused.status, "stock_exhausted");
  assert.ok(!("incident_id" in refused));
  await manager.call(`/manager?campaign=${batch.campaign_id}`, 200, { pageTitle: "الإصدار متوقف لهذه الفئة" });
  const policy = await admin.rpc("scr05a_settings", { ...actor, p_campaign: batch.campaign_id });
  assert.ok(!policy.error);
  const update = { action: "settings", campaignId: batch.campaign_id, policyId: policy.data.policyId,
    settings: { ...settings, renewalEnabled: true, renewalLimit: 1 } };
  await manager.call("/api/manager/campaigns", 200, { method: "POST", body: update });
  await manager.call("/api/manager/campaigns", 409, { method: "POST", body: update });
  assert.equal((await issue("MANAGER-NEXT")).status, "issued");
  const stock = await admin.rpc("scr05a_inventory", { ...actor, p_campaign: batch.campaign_id });
  assert.ok(!stock.error);
  assert.equal(stock.data.find(row => row.tier === "standard").renewals_done, 1);
  await manager.call(`/manager?campaign=${batch.campaign_id}`, 200, { pageTitle: "إجمالي البطاقات العادية" });

  const open = new URL(issued.open_url);
  const token = new URLSearchParams(open.hash.slice(1)).get("open");
  const { data: original, error: originalError } = await managerDb.from("cards").select("scratch_expires_at")
    .eq("id", issued.card_id).single();
  assert.ok(!originalError && original.scratch_expires_at);
  await changeIssuance();
  assert.equal((await issue("MANAGER-AFTER-CANCEL")).status, "campaign_unavailable");

  const revealed = await anonymous.call("/api/scratch", 200, {
    method: "POST", body: { token, progressBasisPoints: 6000 },
  });
  assert.equal(revealed.status, "revealed");
  const { data: card, error: cardError } = await managerDb.from("cards")
    .select("scratch_expires_at,revealed_at,redeem_expires_at").eq("id", issued.card_id).single();
  assert.ok(!cardError);
  assert.equal(card.scratch_expires_at, original.scratch_expires_at);
  assert.equal(Date.parse(card.redeem_expires_at) - Date.parse(card.revealed_at), 7 * 86400 * 1000);
  const redeemed = await manager.call("/api/scratch/redeem", 200, {
    method: "POST", body: { action: "confirm", token: revealed.redeem_token,
      receiptNumber: "MANAGER-AFTER-CANCEL-REDEEM", eligibleAmountFils: 5000 },
  });
  assert.equal(redeemed.status, "redeemed");
  assert.equal(redeemed.applied_amount_fils, 1255);

  assert.equal((await post(manager, 409, { action: "settle" })).error, "inventory_workflow_retired");
  assert.equal((await post(manager, 409, release)).error, "inventory_workflow_retired");
  console.log("PASS: manager settings, stale revisions, stock renewal, retired operations, and post-cancellation card rights.");
}

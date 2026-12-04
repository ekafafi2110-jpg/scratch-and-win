import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

export async function verifyScratch({ admin, managerDb, actor, browser, signInManager, employee, origin }) {
  const issuePath = "/api/scratch/issue";
  const customerPath = "/api/scratch";
  const redeemPath = "/api/scratch/redeem";
  const post = (client, route, body, status = 200) => client.call(route, status, { method: "POST", body });
  const voucher = { tier: "standard", name: "Synthetic voucher", kind: "voucher", value_fils: 1000 };
  const publish = async (name, quantity) => {
    const { data, error } = await admin.rpc("scr03_publish_version", {
      ...actor, p_campaign: null, p_name: name, p_starts_at: new Date(Date.now() - 60000).toISOString(),
      p_ends_at: null, p_prizes: [{ ...voucher, quantity }],
    });
    assert.ok(!error, `Campaign publication failed: ${error?.message}`);
    return data;
  };

  const campaign = await publish("Synthetic QR journey", 1);
  const issuer = browser();
  await signInManager(issuer);
  const issue = { receiptNumber: "flow-1", netAmountFils: 5000 };
  await post(employee, issuePath, issue, 403);
  await post(issuer, issuePath, issue, 428);
  assert.equal((await post(issuer, issuePath, { ...issue, recoverOnly: true })).status, "no_existing_card");
  assert.equal((await post(issuer, issuePath, { ...issue, netAmountFils: 4999 })).status, "ineligible");
  const issued = await post(issuer, issuePath, issue);
  assert.equal(issued.status, "issued");
  const open = new URL(issued.open_url);
  assert.equal(open.origin, origin);
  assert.equal(open.pathname, "/scratch");
  const token = new URLSearchParams(open.hash.slice(1)).get("open");
  assert.ok(/^[a-f0-9]{64}$/.test(token ?? ""), "Open token is an opaque fragment");
  assert.ok(issued.qr_data_url.startsWith("data:image/png;base64,"));
  assert.ok(!("prize" in issued || "redeem_token" in issued || "tier" in issued));
  const reprinted = await post(issuer, issuePath, { ...issue, receiptNumber: " FLOW-1 ", recoverOnly: true });
  assert.ok(reprinted.open_url === issued.open_url, "Same browser reprints the original QR");

  assert.equal((await post(issuer, issuePath, { ...issue, netAmountFils: 10000 })).status, "duplicate_invoice");
  assert.equal((await post(issuer, issuePath, { ...issue, receiptNumber: "flow-stock" })).status, "stock_exhausted");
  await post(issuer, customerPath, { token, progressBasisPoints: 6000 }, 403);
  await issuer.call("/api/auth/logout", 204, { method: "POST" });
  const blocked = await post(issuer, customerPath, { token, progressBasisPoints: 6000 }, 403);
  assert.equal(blocked.error, "issuer_browser");
  const customer = browser();
  await customer.call(open.pathname + open.hash, 200, { pageTitle: "بطاقة اكشط واربح" });
  for (const request of [{ token }, { token, progressBasisPoints: 5999 }]) {
    const covered = await post(customer, customerPath, request);
    assert.equal(covered.status, "issued");
    assert.equal(covered.tier, "standard");
    assert.equal(covered.scratch_threshold_basis_points, 6000);
    assert.ok(!("prize" in covered || "redeem_token" in covered || "qr_data_url" in covered));
  }
  const revealed = await post(customer, customerPath, { token, progressBasisPoints: 6000 });
  assert.equal(revealed.status, "revealed");
  assert.ok(revealed.redeem_token !== token);
  const reopened = await post(customer, customerPath, { token });
  assert.equal(reopened.redeem_token, revealed.redeem_token);
  assert.equal(reopened.redeem_expires_at, revealed.redeem_expires_at);
  assert.ok(revealed.qr_data_url.startsWith("data:image/png;base64,"));
  await signInManager(issuer);
  const scan = await post(issuer, redeemPath, { action: "quote", token: revealed.redeem_token });
  assert.equal(scan.status, "redeemable");
  assert.equal(scan.redeem_expires_at, revealed.redeem_expires_at);
  assert.equal((await post(issuer, redeemPath, { action: "quote", token })).status, "not_found");
  const missingReceipt = await post(issuer, redeemPath, { action: "confirm", token: revealed.redeem_token }, 400);
  assert.equal(missingReceipt.error, "receipt_required");
  const redemption = {
    action: "confirm", token: revealed.redeem_token, receiptNumber: "flow-checkout", eligibleAmountFils: 501,
    appliedAmountFils: 999999, // Untrusted input cannot override the database calculation.
  };
  const completed = await post(issuer, redeemPath, redemption);
  assert.equal(completed.status, "redeemed");
  assert.equal(completed.applied_amount_fils, 501);
  assert.equal(completed.net_paid_fils, 0);
  const { data: receiptRecord, error: receiptError } = await managerDb.from("redemptions")
    .select("receipt_key,redeemed_by,redeemed_at").eq("id", completed.redemption_id).single();
  assert.ok(!receiptError && receiptRecord?.redeemed_at);
  assert.equal(receiptRecord.receipt_key, "FLOW-CHECKOUT");
  assert.equal(receiptRecord.redeemed_by, actor.p_actor);
  assert.equal((await post(employee, redeemPath, { ...redemption, receiptNumber: "other" })).status, "already_redeemed");

  const rpc = async (name, args) => {
    const { data, error } = await admin.rpc(name, args);
    assert.ok(!error, `${name} failed: ${error?.message}`);
    return data;
  };
  const pause = (id) => rpc("scr03_pause_campaign", {
    ...actor, p_campaign: id, p_paused: true, p_reason: "Switch integration campaign",
  });
  await pause(campaign.campaign_id);
  const { campaign_id: single } = await publish("Synthetic concurrent last slot", 1);
  const source = randomBytes(32).toString("hex");
  const issueRace = (campaignId, receiptNumber, browserKey = source) => rpc("scr03_issue", {
    ...actor, p_campaign: campaignId, p_receipt: receiptNumber, p_amount_fils: 5000, p_browser: browserKey,
  });
  const competingIssues = await Promise.all([
    issueRace(single, "race-shared"),
    issueRace(single, " RACE-SHARED ", randomBytes(32).toString("hex")),
    ...Array.from({ length: 5 }, (_, index) => issueRace(single, `race-slot-${index}`)),
  ]);
  const winner = competingIssues.find(entry => entry.status === "issued");
  assert.ok(winner?.open_token);
  assert.deepEqual(competingIssues.map(({ status }) => status).sort(),
    ["duplicate_invoice", "issued", ...Array(5).fill("stock_exhausted")]);
  assert.ok(competingIssues.every(entry => !("incident_id" in entry)));
  const { data: recordedInvoices, error: blockedError } = await managerDb.from("invoices").select("id")
    .eq("campaign_id", single);
  assert.ok(!blockedError && recordedInvoices.length === 1);
  const policy = await rpc("scr05a_settings", { ...actor, p_campaign: single });
  await rpc("scr05a_settings", { ...actor, p_campaign: single, p_expected_policy: policy.policyId,
    p_rules: { renewal_enabled: true, renewal_limit: 1 } });
  const renewRace = await Promise.all(Array.from({ length: 5 }, (_, index) =>
    issueRace(single, index % 2 ? " renewal-race " : "RENEWAL-RACE")));
  assert.ok(renewRace.every(item => item.status === "issued" && item.card_id === renewRace[0].card_id));
  const finalSlot = await Promise.all(Array.from({ length: 5 }, (_, index) => issueRace(single, `renewal-stop-${index}`)));
  assert.ok(finalSlot.every(item => item.status === "stock_exhausted" && !("incident_id" in item)));
  const inventory = await rpc("scr05a_inventory", { ...actor, p_campaign: single });
  const silver = inventory.find(item => item.tier === "standard");
  assert.equal(silver.renewals_done, 1);
  assert.equal(silver.total_issued, 2);

  const raised = await rpc("scr05a_settings", { ...actor, p_campaign: single });
  await rpc("scr05a_settings", { ...actor, p_campaign: single, p_expected_policy: raised.policyId,
    p_rules: { renewal_limit: 2 } });
  const uniqueRace = await Promise.all(Array.from({ length: 5 }, (_, index) =>
    issueRace(single, `distinct-renewal-${index}`)));
  assert.equal(uniqueRace.filter(item => item.status === "issued").length, 1);
  assert.equal(uniqueRace.filter(item => item.status === "stock_exhausted").length, 4);
  const after = await rpc("scr05a_inventory", { ...actor, p_campaign: single });
  assert.equal(after.find(item => item.tier === "standard").renewals_done, 2);

  await pause(single);
  const { campaign_id: other } = await publish("Synthetic subsequent campaign", 2);
  assert.equal((await issueRace(other, "race-shared")).status, "duplicate_invoice");
  const repeat = await Promise.all(Array.from({ length: 4 }, () => issueRace(other, "race-retry")));
  assert.ok(repeat.every((entry) => entry.status === "issued" && entry.open_token === repeat[0].open_token));
  const revealRace = (openToken) => rpc("scr03_customer", {
    p_token: openToken, p_progress: 6000, p_browser: randomBytes(32).toString("hex"), p_signed_in: false,
  });
  const reveals = await Promise.all(Array.from({ length: 5 }, () => revealRace(winner.open_token)));
  assert.ok(reveals.every((entry) => entry.status === "revealed" && entry.redeem_token === reveals[0].redeem_token));

  const redeemRace = (receipt) => rpc("scr03_redeem", {
    ...actor, p_token: reveals[0].redeem_token, p_confirm: true, p_receipt: receipt,
    p_eligible_fils: 999, p_purchase_fils: 999,
  });
  const redemptions = await Promise.all(Array.from({ length: 5 }, (_, index) => redeemRace(`race-redeem-${index}`)));
  assert.equal(redemptions.filter(({ status }) => status === "redeemed").length, 1);
  assert.equal(redemptions.filter(({ status }) => status === "already_redeemed").length, 4);
  const retry = await redeemRace(`race-redeem-${redemptions.findIndex(({ status }) => status === "redeemed")}`);
  assert.equal(retry.redemption_id, redemptions.find(({ status }) => status === "redeemed").redemption_id);

  const secondOther = await issueRace(other, "race-other-slot");
  const otherReveals = await Promise.all([revealRace(repeat[0].open_token), revealRace(secondOther.open_token)]);
  const competingCheckout = await Promise.all(otherReveals.map((card, index) => rpc("scr03_redeem", {
    ...actor, p_token: card.redeem_token, p_confirm: true, p_receipt: index ? " RACE-CHECKOUT " : "race-checkout",
    p_eligible_fils: 1200, p_purchase_fils: 6200,
  })));
  assert.deepEqual(competingCheckout.map(({ status }) => status).sort(), ["receipt_conflict", "redeemed"]);
  assert.equal(competingCheckout.find(({ status }) => status === "redeemed").net_paid_fils, 5200);

  const { data: events, error: auditError } = await managerDb.from("audit_events").select("action")
    .eq("details->>card_id", winner.card_id);
  assert.ok(!auditError, "Manager can verify the transactional audit trail");
  assert.deepEqual(events.map(({ action }) => action).sort(), ["card.issued", "card.redeemed", "card.revealed"]);
  await pause(other);
  console.log("PASS: scratch API, separate QR codes, signed issuing browser guard through logout, and concurrent receipt, stock, reveal, and redemption.");
}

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
  const issue = { campaignId: campaign.campaign_id, receiptNumber: "flow-1", netAmountFils: 5000 };
  await post(employee, issuePath, issue, 403);
  await post(issuer, issuePath, issue, 428);
  const issued = await post(issuer, issuePath, issue);
  assert.equal(issued.status, "issued");
  const open = new URL(issued.open_url);
  assert.equal(open.origin, origin);
  assert.equal(open.pathname, "/scratch");
  const token = new URLSearchParams(open.hash.slice(1)).get("open");
  assert.ok(/^[a-f0-9]{64}$/.test(token ?? ""), "Open token is an opaque fragment");
  assert.ok(issued.qr_data_url.startsWith("data:image/png;base64,"));
  assert.ok(!("prize" in issued || "redeem_token" in issued));
  const reprinted = await post(issuer, issuePath, { ...issue, receiptNumber: " FLOW-1 " });
  assert.ok(reprinted.open_url === issued.open_url, "Same browser reprints the original QR");

  await post(issuer, customerPath, { token, progressBasisPoints: 6000 }, 403);
  await issuer.call("/api/auth/logout", 204, { method: "POST" });
  const blocked = await post(issuer, customerPath, { token, progressBasisPoints: 6000 }, 403);
  assert.equal(blocked.error, "issuer_browser");
  const customer = browser();
  await post(customer, customerPath, { token, progressBasisPoints: 6000 }, 200);
  const revealed = await post(customer, customerPath, { token, progressBasisPoints: 6000 });
  assert.equal(revealed.status, "revealed");
  assert.ok(revealed.redeem_token !== token);
  assert.ok(revealed.qr_data_url.startsWith("data:image/png;base64,"));
  await signInManager(issuer);
  const scan = await post(issuer, redeemPath, { action: "quote", token: revealed.redeem_token });
  assert.equal(scan.status, "redeemable");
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
  const { campaign_id: single } = await publish("Synthetic concurrent last slot", 1);
  const { campaign_id: other } = await publish("Synthetic concurrent other campaign", 2);
  const source = randomBytes(32).toString("hex");
  const issueRace = (campaignId, receiptNumber) => rpc("scr03_issue", {
    ...actor, p_campaign: campaignId, p_receipt: receiptNumber, p_amount_fils: 5000, p_browser: source,
  });
  const across = await Promise.all([issueRace(single, "race-shared"), issueRace(other, " RACE-SHARED ")]);
  assert.deepEqual(across.map(({ status }) => status).sort(), ["duplicate_invoice", "issued"]);

  const many = await Promise.all(Array.from({ length: 5 }, (_, index) => issueRace(single, `race-slot-${index}`)));
  const winner = across[0].status === "issued" ? across[0] : many.find(({ status }) => status === "issued");
  assert.ok(winner?.open_token);
  assert.equal(many.filter(({ status }) => status === "issued").length, across[0].status === "issued" ? 0 : 1);
  assert.equal(many.filter(({ status }) => status === "stock_exhausted").length, across[0].status === "issued" ? 5 : 4);
  assert.equal(new Set(many.filter((entry) => entry.incident_id).map((entry) => entry.incident_id)).size,
    many.filter((entry) => entry.incident_id).length);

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

  const secondOther = across[1].status === "issued" ? across[1] : await issueRace(other, "race-other-slot");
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
  console.log("PASS: scratch API, separate QR codes, signed issuing browser guard through logout, and concurrent receipt, stock, reveal, and redemption.");
}

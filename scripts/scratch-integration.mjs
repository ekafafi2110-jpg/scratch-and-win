import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { strFromU8, unzipSync } from "fflate";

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

  const dateIssuer = browser();
  await signInManager(dateIssuer);
  await verifyDateReport({ admin, managerDb, actor, publish, issuer: dateIssuer, employee, post, origin });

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
    assert.ok(!("prize" in covered || "redeem_token" in covered || "qr_data_url" in covered || "card_number" in covered));
  }
  const revealed = await post(customer, customerPath, { token, progressBasisPoints: 6000 });
  assert.equal(revealed.status, "revealed");
  assert.ok(revealed.redeem_token !== token);
  assert.equal(revealed.card_number, issued.card_id.slice(0, 8).toUpperCase());
  await post(customer, redeemPath, { action: "quote", cardNumber: revealed.card_number }, 401);
  const reopened = await post(customer, customerPath, { token });
  assert.equal(reopened.redeem_token, revealed.redeem_token);
  assert.equal(reopened.redeem_expires_at, revealed.redeem_expires_at);
  assert.ok(revealed.qr_data_url.startsWith("data:image/png;base64,"));
  await signInManager(issuer);
  const scan = await post(issuer, redeemPath, { action: "quote", token: revealed.redeem_token });
  assert.equal(scan.status, "redeemable");
  assert.equal(scan.redeem_expires_at, revealed.redeem_expires_at);
  const cardNumber = `  ${revealed.card_number.toLowerCase()}  `;
  assert.deepEqual(await post(employee, redeemPath, { action: "quote", cardNumber }), scan);
  assert.equal((await post(issuer, redeemPath, { action: "quote", token })).status, "not_found");
  const missingReceipt = await post(issuer, redeemPath, { action: "confirm", token: revealed.redeem_token }, 400);
  assert.equal(missingReceipt.error, "receipt_required");
  const redemption = {
    action: "confirm", token: revealed.redeem_token, receiptNumber: "flow-checkout", eligibleAmountFils: 501,
    appliedAmountFils: 999999, // Untrusted input cannot override the database calculation.
  };
  const { token: qrToken, ...checkout } = redemption;
  const completed = await post(issuer, redeemPath, { ...checkout, cardNumber });
  assert.equal(qrToken, revealed.redeem_token);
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
  const receipts = ["race-shared", " RACE-SHARED ",
    ...Array.from({ length: 5 }, (_, index) => `race-slot-${index}`)];
  const competingIssues = await Promise.all(receipts.map((receipt, index) =>
    issueRace(single, receipt, index === 1 ? randomBytes(32).toString("hex") : source)));
  const winnerIndex = competingIssues.findIndex(entry => entry.status === "issued");
  const winner = competingIssues[winnerIndex];
  assert.ok(winner?.open_token);
  const receiptKeys = receipts.map(receipt => receipt.trim().toUpperCase());
  const winningReceipt = receiptKeys[winnerIndex];
  assert.deepEqual(competingIssues.map(({ status }) => status),
    receiptKeys.map((receipt, index) => {
      if (index === winnerIndex) return "issued";
      return receipt === winningReceipt ? "duplicate_invoice" : "stock_exhausted";
    }));
  assert.ok(competingIssues.every(entry => !("incident_id" in entry)));

  const { data: recordedInvoices, error: blockedError } = await managerDb.from("invoices")
    .select("id,receipt_key,net_amount_fils").eq("campaign_id", single);
  assert.ifError(blockedError);
  assert.deepEqual(recordedInvoices.map(({ receipt_key, net_amount_fils }) => [receipt_key, net_amount_fils]),
    [[winningReceipt, 5000]]);
  const { data: recordedCards, error: cardsError } = await managerDb.from("cards").select("id,invoice_id")
    .eq("campaign_id", single);
  assert.ifError(cardsError);
  assert.deepEqual(recordedCards, [{ id: winner.card_id, invoice_id: recordedInvoices[0].id }]);
  const lastSlotStock = await rpc("scr05a_inventory", { ...actor, p_campaign: single });
  const lastSlotSilver = lastSlotStock.find(item => item.tier === "standard");
  assert.equal(lastSlotSilver.total_issued, 1);
  assert.equal(lastSlotSilver.remaining, 0);
  assert.equal(lastSlotSilver.renewals_done, 0);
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
  assert.equal((await issueRace(other, winningReceipt)).status, "duplicate_invoice");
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
  await verifyPreviousReceipts({ issuer, employee, origin, post, publish, rpc, actor, pause, issuePath, issueRace, managerDb });
  console.log("PASS: scratch API, separate QR codes, signed issuing browser guard through logout, and concurrent receipt, stock, reveal, and redemption.");
}


async function verifyPreviousReceipts({ issuer, employee, origin, post, publish, rpc, actor, pause, issuePath, issueRace, managerDb }) {
  const previousPath = "/api/scratch/previous-issue";
  const { campaign_id: campaign } = await publish("Synthetic previous receipts", 1);
  // Record a POS timestamp strictly after the initial availability observation.
  await setTimeout(1100);
  const purchaseLocal = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Amman", dateStyle: "short", timeStyle: "medium",
  }).format(new Date()).replace(" ", "T");
  const data = { receiptNumber: "previous-http", netAmountFils: 5001, purchaseLocal, verifiedReceipt: true };
  await issuer.call("/manager/previous-receipt", 200, { pageTitle: "إصدار عن فاتورة سابقة" });
  await post(employee, previousPath, data, 403);
  assert.equal((await post(issuer, previousPath, { ...data, verifiedReceipt: false }, 400)).error, "receipt_verification_required");
  assert.equal((await post(issuer, previousPath, { ...data, receiptNumber: "race-retry" })).status, "duplicate_invoice");

  const competing = await Promise.all([
    post(issuer, previousPath, data),
    issueRace(campaign, "previous-ordinary-race"),
    post(issuer, previousPath, { ...data, receiptNumber: "previous-distinct" }),
  ]);
  assert.equal(competing.filter(entry => entry.status === "issued").length, 1);
  assert.ok(competing.every(entry => ["issued", "stock_exhausted", "exceptional_disabled"].includes(entry.status)));

  await rpc("scr05b_set_exceptional", { ...actor, p_campaign: campaign, p_enabled: true });
  await pause(campaign);
  const exceptionalData = { ...data, receiptNumber: "previous-exceptional-race" };
  const exceptional = await Promise.all([
    ...Array.from({ length: 4 }, () => post(issuer, previousPath, exceptionalData)),
    issueRace(campaign, " PREVIOUS-EXCEPTIONAL-RACE "),
  ]);
  const matching = exceptional.slice(0, 4);
  // If the ordinary request takes the receipt lock first, the paused campaign rejects it.
  assert.ok(["duplicate_invoice", "campaign_unavailable"].includes(exceptional[4].status));
  assert.ok(matching.every(card => card.status === "issued" && card.card_id === matching[0].card_id));
  assert.equal(new URL(matching[0].open_url).origin, origin);
  assert.ok(matching[0].qr_data_url.startsWith("data:image/png;base64,"));
  assert.ok(!("prize" in matching[0] || "redeem_token" in matching[0]));
  assert.equal((await post(issuer, issuePath, {
    receiptNumber: exceptionalData.receiptNumber, netAmountFils: exceptionalData.netAmountFils, recoverOnly: true,
  })).open_url, matching[0].open_url);
  const { data: cards, error } = await managerDb.from("cards").select("issue_kind,prize_slot_id").eq("campaign_id", campaign);
  assert.ok(!error);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.find(c => c.issue_kind === "exceptional"), { issue_kind: "exceptional", prize_slot_id: null });
  const inventory = await rpc("scr05a_inventory", { ...actor, p_campaign: campaign });
  const silver = inventory.find(item => item.tier === "standard");
  assert.equal(silver.total_issued, 1);
  assert.equal(silver.renewals_done, 0);
  assert.equal(silver.remaining, 0);
  const { data: grant, error: ledgerError } = await managerDb.rpc("scr04_ledger", {
    p_mode: "issues", p_from: purchaseLocal.slice(0, 10), p_to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    p_search: "PREVIOUS-EXCEPTIONAL-RACE", p_offset: 0, p_limit: 20,
  });
  assert.ok(!ledgerError, ledgerError?.message);
  assert.equal(grant.count, 1);
  assert.equal(grant.rows[0].issue_kind, "exceptional");
  assert.equal(grant.rows[0].tier, "standard");
  const { purchaseLocal: legacyTime, ...dateInput } = exceptionalData;
  const dateReprint = await post(issuer, previousPath, { ...dateInput, purchaseDate: legacyTime.slice(0, 10) });
  assert.equal(dateReprint.open_url, matching[0].open_url);
  await post(employee, previousPath, { ...dateInput, purchaseDate: legacyTime.slice(0, 10) }, 403);
  assert.ok(grant.rows[0].purchased_at);
  assert.equal(grant.rows[0].prize_name, null);
  await verifyReporting({ managerDb, issuer, employee, campaign, purchaseLocal });
  console.log("PASS: prior receipt API, concurrent last slot and normalized exceptional reprints, role checks, QR continuity, and unchanged inventory.");
}


async function verifyDateReport({ admin, managerDb, actor, publish, issuer, employee, post, origin }) {
  const { campaign_id: campaign } = await publish("Synthetic date-only report", 1);
  await setTimeout(1100);
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Amman", dateStyle: "short", timeStyle: "medium",
  }).format(new Date()).replace(" ", "T");
  const day = local.slice(0, 10);
  const dateInput = { receiptNumber: "REPORT-DATE-ORDINARY", netAmountFils: 5123, verifiedReceipt: true, purchaseDate: day };
  const route = "/api/scratch/previous-issue";
  await post(employee, route, dateInput, 403);
  await post(issuer, route, dateInput, 428);
  const first = await post(issuer, route, dateInput);
  assert.equal(first.status, "issued");
  assert.equal(new URL(first.open_url).origin, origin);
  const noStock = { ...dateInput, receiptNumber: "REPORT-DATE-EXCEPTIONAL" };
  assert.equal((await post(issuer, route, noStock)).status, "exceptional_disabled");
  const enabled = await admin.rpc("scr05b_set_exceptional", { ...actor, p_campaign: campaign, p_enabled: true });
  assert.ok(!enabled.error, enabled.error?.message);
  const extra = await post(issuer, route, noStock);
  assert.equal(extra.status, "issued");
  assert.equal((await post(issuer, route, noStock)).open_url, extra.open_url);
  assert.equal((await post(issuer, route, dateInput)).open_url, first.open_url);

  const { purchaseDate, ...legacyInput } = dateInput;
  const legacyReceipt = "REPORT-LEGACY-EXCEPTIONAL";
  const legacy = await post(issuer, route, { ...legacyInput, receiptNumber: legacyReceipt, purchaseLocal: local });
  assert.equal(legacy.status, "issued");
  assert.equal((await post(issuer, route, { ...legacyInput, receiptNumber: legacyReceipt, purchaseDate })).open_url, legacy.open_url);

  const dayAfter = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const { data: ledger, error } = await managerDb.rpc("scr05c_ledger", {
    p_campaign: campaign, p_mode: "issues", p_from: day, p_to: dayAfter, p_search: "REPORT", p_offset: 0, p_limit: 20,
    p_card_status: "issued", p_issue_class: "exceptional",
  });
  assert.ok(!error, error?.message);
  assert.equal(ledger.count, 2);
  assert.equal(ledger.amountFils, 10246);
  assert.deepEqual(ledger.rows.map(row => row.issue_receipt), [legacyReceipt, noStock.receiptNumber]);
  assert.equal(ledger.rows[0].purchased_on, null);
  assert.ok(ledger.rows[0].purchased_at);
  assert.deepEqual([ledger.rows[1].purchased_on, ledger.rows[1].purchased_at], [day, null]);
  const query = new URLSearchParams({
    campaign, q: "REPORT", status: "issued", issue: "exceptional", period: "range", from: day, to: dayAfter, asOf: ledger.asOf,
  });
  const page = await issuer.call(`/manager/ledger?${query}`, 200, { pageTitle: "تاريخ الشراء (عمّان)" });
  const rendered = day.split("-").reverse().join("/");
  const renderedTime = `${rendered} ${local.slice(11, 16)}`;
  const rows = page.match(/<tr(?:\s[^>]*)?>(?:(?!<\/tr>)[\s\S])*<\/tr>/g) ?? [];
  const reportRows = rows.filter(row => row.includes(legacyReceipt) || row.includes(noStock.receiptNumber));
  assert.equal(reportRows.length, 2);
  assert.ok(reportRows[0].includes(legacyReceipt) && reportRows[0].includes(renderedTime));
  assert.ok(reportRows[1].includes(noStock.receiptNumber) && reportRows[1].includes(rendered));
  assert.doesNotMatch(reportRows[1], /وقت الشراء/);
  assert.ok(!page.includes(dateInput.receiptNumber));
  const file = await issuer.call(`/api/manager/ledger/export?${query}`, 200, { xlsx: true });
  const workbook = Object.entries(unzipSync(file)).filter(([name]) => name.endsWith(".xml"));
  const sheet = strFromU8(workbook.find(([name]) => name === "xl/worksheets/sheet1.xml")[1]);
  const strings = strFromU8(workbook.find(([name]) => name === "xl/sharedStrings.xml")[1]);
  const values = [...strings.matchAll(/<si><t(?:\s[^>]*)?>([^<]*)<\/t><\/si>/g)].map(match => match[1]);
  function cell(address) {
    const match = new RegExp(`<c\\b([^>]*\\br="${address}"[^>]*)><v>([^<]*)<\\/v><\\/c>`).exec(sheet);
    if (!match) return null;
    return match[1].includes('t="s"') ? values[Number(match[2])] : match[2];
  }
  assert.equal(cell("D2"), legacyReceipt);
  assert.equal(cell("D3"), noStock.receiptNumber);
  assert.equal(cell("E2"), "5.123");
  assert.equal(cell("E3"), "5.123");
  assert.equal(cell("P2"), renderedTime);
  assert.equal(cell("R2"), null);
  assert.equal(cell("P3"), null);
  assert.equal(cell("R3"), rendered);
  assert.equal((sheet.match(/<row(?:\s|>)/g) ?? []).length, 3);

  const paused = await admin.rpc("scr03_pause_campaign", {
    ...actor, p_campaign: campaign, p_paused: true, p_reason: "Finish synthetic date-only report",
  });
  assert.ok(!paused.error, paused.error?.message);
  console.log("PASS: date-only ordinary and exceptional QR recovery, ledger precision and date-only XLSX cells.");
}

async function verifyReporting({ managerDb, issuer, employee, campaign, purchaseLocal }) {
  const report = async (name, args) => {
    const { data, error } = await managerDb.rpc(name, args);
    assert.ok(!error, error?.message);
    return data;
  };
  const scoped = await report("scr05c_dashboard", { p_campaign: campaign });
  const all = await report("scr05c_dashboard", { p_campaign: null });
  assert.equal(scoped.issued, 2);
  assert.equal(scoped.exceptional, 1);
  assert.equal(scoped.redeemed, 0);
  assert.equal(scoped.activity.reduce((total, day) => total + day.issued, 0), 2);
  assert.ok(all.issued > scoped.issued && all.redeemed > scoped.redeemed);
  assert.equal(all.redemptionRate, Math.round(1000 * all.redeemed / all.issued) / 10);
  assert.equal(all.activity.reduce((total, day) => total + day.issued, 0), all.issued);
  await issuer.call("/manager", 200, { pageTitle: "Synthetic subsequent campaign" });
  await issuer.call(`/manager?campaign=${campaign}`, 200, { pageTitle: "الإصدارات الاستثنائية" });

  const filters = {
    p_mode: "issues", p_from: purchaseLocal.slice(0, 10), p_to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    p_campaign: campaign, p_search: "PREVIOUS", p_card_status: "issued", p_issue_class: "exceptional",
    p_offset: 0, p_limit: 20,
  };
  const ledger = await report("scr05c_ledger", filters);
  assert.equal(ledger.count, 1);
  assert.equal(ledger.amountFils, 5001);
  assert.equal(ledger.rows[0].issue_receipt, "PREVIOUS-EXCEPTIONAL-RACE");
  assert.ok(ledger.rows[0].purchased_at);
  assert.equal((await report("scr05c_ledger", { ...filters, p_card_status: "redeemed" })).count, 0);
  assert.equal((await report("scr05c_ledger", { ...filters, p_issue_class: "ordinary" })).count, 1);
  assert.equal((await report("scr05c_ledger", { ...filters, p_search: "NO SUCH RECEIPT" })).count, 0);
  assert.equal((await report("scr05c_ledger", { ...filters, p_from: "2000-01-01", p_to: "2000-01-01" })).count, 0);
  const query = new URLSearchParams({
    campaign, mode: "issues", status: "issued", issue: "exceptional", q: "PREVIOUS",
    period: "range", from: filters.p_from, to: filters.p_to, asOf: ledger.asOf,
  });
  await issuer.call(`/manager/ledger?${query}`, 200, { pageTitle: "PREVIOUS-EXCEPTIONAL-RACE" });
  const asyncLedger = await issuer.call(`/api/manager/ledger?${query}`, 200);
  assert.equal(asyncLedger.filters.search, filters.p_search);
  assert.equal(asyncLedger.ledger.amountFils, ledger.amountFils);
  assert.equal(asyncLedger.ledger.count, ledger.count);
  assert.deepEqual(asyncLedger.ledger.rows.map(row => row.id), ledger.rows.map(row => row.id));
  await employee.call(`/api/manager/ledger/export?${query}`, 403);
  const xlsx = unzipSync(await issuer.call(`/api/manager/ledger/export?${query}`, 200, { xlsx: true }));
  const worksheet = strFromU8(xlsx["xl/worksheets/sheet1.xml"]);
  const workbookText = Object.entries(xlsx).filter(([name]) => name.endsWith(".xml"))
    .map(([, contents]) => strFromU8(contents)).join("");
  assert.match(workbookText, /PREVIOUS-EXCEPTIONAL-RACE/);
  assert.doesNotMatch(workbookText, /PREVIOUS-ORDINARY-RACE|PREVIOUS-DISTINCT|FLOW-CHECKOUT/);
  assert.match(worksheet, /<v>5\.001<\/v>/);
  assert.match(workbookText, /0\.000/);
  assert.equal((worksheet.match(/<row(?:\s|>)/g) ?? []).length, 2);
  console.log("PASS: scoped and weighted dashboard, filtered receipt ledger, integer fils and XLSX row parity.");
}

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

const user = "11111111-1111-4111-8111-111111111111";
const id = (i) => "22222222-2222-4222-8222-" + String(i).padStart(12, "0");
const campaigns = Array.from({ length: 8 }, (_, i) => ({
  id: id(i), name: "CampaignFixture" + i, starts_at: null, ends_at: null,
  cancelled_at: i === 1 ? "2026-12-01T00:00:00Z" : null, issuance_paused: false,
}));
const latest = (campaign) => campaign.id === id(7) ? [] : [{ id: id(100 + campaigns.indexOf(campaign)) }];
const stock = { tier: "standard", cycle_no: 0, quantity: 87, issued: 25, remaining: 62,
  renewals_done: 0, renewal_limit: 1, renewals_remaining: 1, total_issued: 25,
  renewal_enabled: true, state: "available" };
const baseline = process.argv.includes("--baseline");
const endpoint = "http://127.0.0.1:3552";
let calls = [];
let role = "manager";
const errors = [];
const backend = createServer(async (req, res) => {
  const url = new URL(req.url, "http://fixture.invalid");
  const path = url.pathname;
  calls.push(path);
  await sleep(55);
  res.setHeader("content-type", "application/json");
  let data;
  try {
    if (path === "/auth/v1/user") data = { id: user, aud: "authenticated", app_metadata: {}, user_metadata: {} };
    else if (path.endsWith("/scr02_auth_context")) data = [{ user_id: user, session_id: user, role, must_change_password: false }];
    else if (path.endsWith("/campaigns")) {
      if (!baseline) {
        assert.match(url.searchParams.get("select"), /campaign_versions(?:![^(]+)?\(id\)/);
        assert.equal(url.searchParams.get("campaign_versions.order"), "version.desc");
        assert.equal(url.searchParams.get("campaign_versions.limit"), "1");
      }
      data = baseline ? campaigns : campaigns.map(c => ({ ...c, campaign_versions: latest(c) }));
    } else if (path.endsWith("/campaign_versions")) {
      assert.ok(baseline);
      data = latest(campaigns.find(c => "eq." + c.id === url.searchParams.get("campaign_id")));
    } else if (path.endsWith("/alerts")) {
      assert.ok(campaigns.slice(0, 7).some(c => "eq." + latest(c)[0].id === url.searchParams.get("campaign_version_id")));
      assert.equal(url.searchParams.get("resolved_at"), "is.null");
      data = url.searchParams.get("campaign_version_id") === "eq." + id(101) ? [{ tier: "standard", kind: "stock_warning" }] : [];
    } else if (path.endsWith("/scr05a_inventory")) data = [stock];
    else if (path.endsWith("/scr05c_dashboard")) data = {
      issued: 25, redeemed: 0, unused: 25, pending: 25, closed: 0, exceptional: 0, redemptionRate: 0, activity: [],
    };
    else assert.fail("Unexpected path " + path);
  } catch (error) {
    errors.push(error.message);
    res.statusCode = 500;
    data = { message: "Fixture assertion failed" };
  }
  res.end(JSON.stringify(data));
});
await new Promise(resolve => backend.listen(3551, "127.0.0.1", resolve));
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3552"], {
  env: { ...process.env, SCRATCH_SUPABASE_URL: "http://127.0.0.1:3551", SCRATCH_SUPABASE_PUBLISHABLE_KEY: "fixture",
    SCRATCH_SUPABASE_SECRET_KEY: "fixture", SCRATCH_APP_ORIGIN: endpoint }, stdio: "inherit",
});
const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const token = [b64({ alg: "HS256" }), b64({ exp, sub: user, session_id: user }), "fixture"].join(".");
const cookie = "scratch-and-win-auth=base64-" + b64({ access_token: token, refresh_token: "fixture", expires_at: exp, user: { id: user } });
async function visit(path, signedIn = true) {
  calls = [];
  const start = performance.now();
  const response = await fetch(endpoint + path, { headers: signedIn ? { cookie } : {}, redirect: "manual", signal: AbortSignal.timeout(8000) });
  const body = await response.text();
  assert.deepEqual(errors, []);
  return { status: response.status, location: response.headers.get("location"), body, ms: Math.round(performance.now() - start),
    calls: calls.filter(path => !path.startsWith("/auth/") && !path.endsWith("/scr02_auth_context")).length };
}
try {
  for (let n = 0; n < 40; n++) {
    try { await visit("/login", false); break; } catch (error) { if (n === 39) throw error; await sleep(250); }
  }
  const samples = { all: [], filtered: [] };
  for (let n = 0; n < 9; n++) {
    const all = await visit("/manager");
    assert.equal(all.status, 200);
    for (const c of campaigns) assert.ok(all.body.includes('aria-label="' + c.name + '"'));
    assert.ok(all.body.includes("المخزون منخفض"));
    assert.ok(all.body.includes("يظهر المخزون بعد اعتماد توزيع الجوائز"));
    assert.equal(all.calls, baseline ? 24 : 16);
    const selected = await visit("/manager?campaign=" + id(1));
    assert.equal(selected.status, 200);
    assert.ok(selected.body.includes('aria-label="CampaignFixture1"'));
    assert.ok(!selected.body.includes('aria-label="CampaignFixture0"'));
    assert.ok(selected.body.includes("المخزون منخفض"));
    assert.equal(selected.calls, baseline ? 5 : 4);
    if (n) { samples.all.push(all.ms); samples.filtered.push(selected.ms); }
  }
  for (const [path, target, signed] of [["/manager", "/login", false], ["/manager", "/employee", true]]) {
    role = "employee";
    const denied = await visit(path, signed);
    assert.equal(denied.status, 307);
    assert.ok(denied.location.endsWith(target));
    assert.equal(denied.calls, 0);
  }
  console.log(JSON.stringify(samples));
} finally { child.kill(); backend.close(); }

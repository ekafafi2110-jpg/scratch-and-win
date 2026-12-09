import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

const baseline = process.argv.includes("--baseline");
const user = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const expiry = Math.floor(Date.now() / 1000) + 3600;
const token = exp => [b64({ alg: "HS256" }), b64({ exp, sub: user, session_id: user }), "fixture"].join(".");
const fresh = token(expiry);
const expired = expiry - 3700;
const cookie = (exp = expiry) => "scratch-and-win-auth=base64-" + b64({
  access_token: token(exp), refresh_token: "fixture-refresh", expires_at: exp, user: { id: user },
});
const routes = {
  identity: "/auth/v1/user", permission: "/rest/v1/rpc/scr02_auth_context",
  refresh: "/auth/v1/token", profiles: "/rest/v1/profiles",
};
let calls = [];
let authStatus = 200;
let permissionStatus = 200;
let role = "manager";
let mustChange = false;
let revokeAfter = Infinity;
let wrongUser = false;

const mock = createServer(async (req, res) => {
  const path = new URL(req.url, "http://fixture.invalid").pathname;
  const n = calls.filter(call => call.path === path).length;
  calls.push({ path, start: performance.now(), authorization: req.headers.authorization });
  await sleep(180);
  let data;
  if (path === routes.identity) {
    res.statusCode = authStatus;
    data = authStatus === 200 ? { id: user, aud: "authenticated", role: "authenticated" }
      : { code: "bad_jwt", message: "Invalid token" };
  } else if (path === routes.permission) {
    res.statusCode = permissionStatus;
    data = permissionStatus !== 200 ? { code: "fixture_error", message: "Permission service unavailable" }
      : n >= revokeAfter ? [] : [{ user_id: wrongUser ? other : user, session_id: user, role,
        must_change_password: mustChange, can_issue: false, can_redeem: false }];
  } else if (path === routes.refresh) {
    data = { access_token: fresh, refresh_token: "fixture-refreshed", expires_in: 3600,
      expires_at: expiry, token_type: "bearer", user: { id: user } };
  } else if (path === routes.profiles) data = [];
  else { res.statusCode = 404; data = { message: "Unknown fixture path" }; }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(data));
});
await new Promise(resolve => mock.listen(3551, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:3552";
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3552"], {
  env: { ...process.env, SCRATCH_SUPABASE_URL: "http://127.0.0.1:3551", SCRATCH_SUPABASE_PUBLISHABLE_KEY: "fixture",
    SCRATCH_SUPABASE_SECRET_KEY: "fixture", SCRATCH_APP_ORIGIN: origin }, stdio: "inherit",
});
async function open(path, signed = cookie()) {
  calls = [];
  const start = performance.now();
  const response = await fetch(origin + path, {
    headers: signed ? { cookie: signed } : {}, redirect: "manual", signal: AbortSignal.timeout(8000),
  });
  const body = await response.text();
  return { response, body, ms: Math.round(performance.now() - start) };
}
function redirect(result, destination) {
  assert.equal(result.response.status, 307);
  assert.equal(new URL(result.response.headers.get("location"), origin).pathname, destination);
}
const redeem = "/manager/redeem";
try {
  for (let i = 0; i < 40; i++) {
    try { await open("/login", ""); break; } catch (error) { if (i === 39) throw error; await sleep(250); }
  }
  const samples = [];
  for (let i = 0; i < 8; i++) {
    const result = await open(redeem);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.includes("رقم البطاقة أو الكوبون"));
    const ids = calls.filter(c => c.path === routes.identity);
    const permissions = calls.filter(c => c.path === routes.permission);
    assert.equal(ids.length, 2);
    assert.equal(permissions.length, 2);
    assert.ok(calls.every(c => c.authorization === "Bearer " + fresh));
    const gaps = ids.map((c, j) => Math.abs(c.start - permissions[j].start));
    assert.ok(gaps.every(gap => baseline ? gap >= 150 : gap < 150), JSON.stringify(gaps));
    if (i) samples.push(result.ms);
  }
  redirect(await open(redeem, ""), "/login");
  assert.equal(calls.length, 0);
  role = "employee";
  redirect(await open(redeem), "/employee");
  role = "manager";
  mustChange = true;
  redirect(await open(redeem), "/change-password");
  mustChange = false;
  wrongUser = true;
  redirect(await open(redeem), "/login");
  wrongUser = false;
  revokeAfter = 1;
  const revoked = await open(redeem);
  assert.ok(!revoked.body.includes("رقم البطاقة أو الكوبون"));
  revokeAfter = 0;
  redirect(await open(redeem), "/login");
  revokeAfter = Infinity;
  authStatus = 401;
  permissionStatus = 500;
  redirect(await open(redeem), "/login");
  authStatus = 200;
  permissionStatus = 200;

  const refreshed = await open(redeem, cookie(expired));
  assert.equal(refreshed.response.status, 200);
  assert.equal(calls.filter(c => c.path === routes.refresh).length, 1);
  assert.ok(calls.filter(c => c.path !== routes.refresh).every(c => c.authorization === "Bearer " + fresh));
  assert.ok(refreshed.response.headers.getSetCookie().some(value => value.startsWith("scratch-and-win-auth=")));
  const api = await open("/api/staff");
  assert.equal(api.response.status, 200);
  assert.ok(calls[1].start - calls[0].start >= 150, "API retains the original independent sequential checks");
  role = "employee";
  assert.equal((await open("/api/staff")).response.status, 403);
  console.log(JSON.stringify({ baseline, samples }));
} finally {
  app.kill();
  mock.close();
}

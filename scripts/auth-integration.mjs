import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { setTimeout } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { bootstrapManager } from "./bootstrap-manager.mjs";
import { localSupabaseSettings } from "./supabase-local.mjs";
import { verifyManager } from "./manager-integration.mjs";
import { verifyScratch } from "./scratch-integration.mjs";

const { url, publishableKey, secretKey } = localSupabaseSettings();
const origin = "http://127.0.0.1:55330";
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const password = () => `Aa1-${randomBytes(24).toString("base64url")}`;

function browser(cookies = new Map()) {
  return {
    copy() { return browser(new Map(cookies)); },
    async call(path, status, { method = "GET", body, rejectOrigin = false, redirectTo, pageTitle, xlsx } = {}) {
      const response = await fetch(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: {
          ...(method === "GET" ? {} : { Origin: rejectOrigin ? "http://wrong.invalid" : origin }),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      for (const header of response.headers.getSetCookie()) {
        const cookie = /^(.*?)=([^;]*)/.exec(header);
        if (!cookie) continue;
        if (/;\s*Max-Age=0(?:;|$)/i.test(header)) cookies.delete(cookie[1]);
        else {
          assert.ok(/;\s*HttpOnly(?:;|$)/i.test(header), "Session cookies are HttpOnly");
          cookies.set(cookie[1], cookie[2]);
        }
      }
      if (xlsx) {
        assert.equal(response.status, status, path);
        assert.match(response.headers.get("content-type") ?? "", /spreadsheetml/);
        const file = new Uint8Array(await response.arrayBuffer());
        assert.deepEqual(file.slice(0, 4), Uint8Array.of(80, 75, 3, 4));
        return file;
      }
      if (redirectTo || pageTitle) {
        assert.equal(response.status, status, path);
        assert.match(response.headers.get("cache-control") ?? "", /no-store/, path);
        if (redirectTo) assert.equal(new URL(response.headers.get("location"), origin).href, new URL(redirectTo, origin).href, path);
        if (pageTitle) {
          const page = await response.text();
          assert.ok(page.includes(pageTitle), path);
          return page;
        }
        return;
      }
      const data = response.status === 204 ? null : await response.json();
      const accepted = Array.isArray(status) ? status : [status];
      assert.ok(accepted.includes(response.status),
        `${method} ${path}: expected ${accepted.join(" or ")}, got ${response.status}${data?.error ? ` (${data.error})` : ""}`);
      assert.match(response.headers.get("cache-control") ?? "", /(?:^|,\s*)no-store(?:,|$)/);
      if (path.startsWith("/api/scratch")) assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      return data;
    },
  };
}

function previewBrowser(host) {
  const cookies = new Map();
  return async (path, body, { source = `https://${host}`, status = 200 } = {}) => {
    const json = JSON.stringify(body);
    // Keep the connection local while exercising Next.js with each preview hostname.
    const outgoing = request(origin + path, {
      method: "POST",
      headers: {
        Host: host, Origin: source, "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(json),
        Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      },
      signal: AbortSignal.timeout(20_000),
    });
    const received = once(outgoing, "response");
    outgoing.end(json);
    const [response] = await received;
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(response.statusCode, status, `${host}${path}: ${data.error ?? data.status ?? ""}`);
    for (const cookie of response.headers["set-cookie"] ?? []) {
      assert.match(cookie, /;\s*Secure(?:;|$)/i);
      assert.match(cookie, /;\s*HttpOnly(?:;|$)/i);
      const [, name, value] = /^(.*?)=([^;]*)/.exec(cookie);
      cookies.set(name, value);
    }
    if (status === 403) {
      assert.equal(data.error, "origin_denied");
      assert.equal(response.headers["set-cookie"], undefined);
    }
    return data;
  };
}

async function verifyAuth() {
  const admin = createClient(url, secretKey, clientOptions);
  const anon = createClient(url, publishableKey, clientOptions);
  const managerPassword = password();

  const { error: signupError } = await anon.auth.signUp({
    email: "forbidden@staff.scratch-and-win.invalid", password: password(),
  });
  assert.equal(signupError?.code, "signup_disabled", "Provider rejects self-signup");

  const managerId = await bootstrapManager(admin, "synthetic-manager", managerPassword);
  await assert.rejects(() => bootstrapManager(admin, "synthetic-manager-two", password()), /already exists/);

  const managerVoucherPages = ["/manager/issue", "/manager/redeem"];
  const manager = browser();
  await manager.call("/login", 200, { pageTitle: "تسجيل الدخول" });
  for (const path of ["/", "/manager", ...managerVoucherPages, "/employee", "/change-password"]) {
    await manager.call(path, 307, { redirectTo: "/login" });
  }
  await manager.call("/api/staff", 401);
  await manager.call("/api/auth/login", 401, {
    method: "POST", body: { username: "synthetic-manager", password: password() },
  });
  await manager.call("/login", 200, { pageTitle: "تسجيل الدخول" });
  await manager.call("/api/auth/login", 403, { method: "POST", rejectOrigin: true });
  const managerAccess = await manager.call("/api/auth/login", 200, {
    method: "POST", body: { username: " Synthetic-Manager ", password: managerPassword },
  });
  assert.deepEqual(managerAccess, {
    userId: managerId, role: "manager", mustChangePassword: false, canIssue: true, canRedeem: true,
  });

  for (const path of ["/", "/login", "/employee", "/change-password"]) {
    await manager.call(path, 307, { redirectTo: "/manager" });
  }
  await manager.call("/manager", 200, { pageTitle: "مساحة المدير" });
  await manager.call("/manager/issue", 200, { pageTitle: "صافي مبلغ الفاتورة" });
  await manager.call("/manager/redeem", 200, { pageTitle: "رقم البطاقة أو رمز الاستبدال" });

  const employee = browser();
  const username = "synthetic-employee";
  const displayName = "موظف اختباري";
  const invalidName = await manager.call("/api/staff", 400, { method: "POST", body: { username } });
  assert.equal(invalidName.error, "invalid_display_name");
  const newEmployee = await manager.call("/api/staff", 200, {
    method: "POST", body: { username, displayName: `  ${displayName}  ` },
  });
  assert.equal(typeof newEmployee.temporaryPassword, "string");
  assert.equal(newEmployee.displayName, displayName);
  assert.equal(newEmployee.username, username);
  const staffPath = `/api/staff/${newEmployee.userId}`;
  await manager.call("/api/staff", 409, { method: "POST", body: { username, displayName } });
  const listed = await manager.call("/api/staff", 200);
  assert.deepEqual(listed.employees, [{
    id: newEmployee.userId,
    username,
    display_name: displayName,
    active: true,
    must_change_password: true,
    staff_permissions: { can_issue: false, can_redeem: false },
  }]);

  await manager.call(staffPath, 204, { method: "PATCH", body: { canIssue: true } });
  const signInEmployee = (actor, suppliedPassword, status = 200) => actor.call("/api/auth/login", status, {
    method: "POST", body: { username, password: suppliedPassword },
  });
  const pending = await signInEmployee(employee, newEmployee.temporaryPassword);
  assert.ok(pending.mustChangePassword && !pending.canIssue && !pending.canRedeem);
  for (const path of ["/", "/login", "/manager", "/employee"]) {
    await employee.call(path, 307, { redirectTo: "/change-password" });
  }
  await employee.call("/change-password", 200, { pageTitle: "تغيير كلمة المرور المؤقتة" });
  await employee.call("/api/staff", 403);
  await employee.call(staffPath, 403, { method: "PATCH", body: { canRedeem: true } });

  const permanentPassword = password();
  await employee.call("/api/auth/password", 400, {
    method: "POST", body: { currentPassword: password(), newPassword: permanentPassword },
  });
  const oldTemporarySession = employee.copy();
  await employee.call("/api/auth/password", 204, {
    method: "POST", body: { currentPassword: newEmployee.temporaryPassword, newPassword: permanentPassword },
  });
  await oldTemporarySession.call("/api/auth/session", [401, 403]);
  await employee.call("/employee", 307, { redirectTo: "/login" });
  await oldTemporarySession.call("/change-password", 307, { redirectTo: "/login" });
  await signInEmployee(employee, newEmployee.temporaryPassword, 401);
  const ready = await signInEmployee(employee, permanentPassword);
  assert.ok(!ready.mustChangePassword && ready.canIssue && !ready.canRedeem);
  for (const path of ["/", "/login", "/manager", ...managerVoucherPages, "/change-password"]) {
    await employee.call(path, 307, { redirectTo: "/employee" });
  }
  await employee.call("/employee", 200, { pageTitle: "مساحة الموظف" });

  const updatedName = "الاسم الاختباري المحدّث";
  await employee.call(staffPath, 403, { method: "PATCH", body: { displayName: updatedName } });
  await manager.call(staffPath, 400, { method: "PATCH", body: { displayName: "  " } });
  await manager.call(staffPath, 204, { method: "PATCH", body: { displayName: `  ${updatedName}  ` } });
  const renamed = await manager.call("/api/staff", 200);
  assert.deepEqual(renamed.employees, [{
    ...listed.employees[0],
    display_name: updatedName,
    must_change_password: false,
    staff_permissions: { can_issue: true, can_redeem: false },
  }]);
  assert.deepEqual(await employee.call("/api/auth/session", 200), ready);
  await signInEmployee(browser(), permanentPassword);

  await manager.call(staffPath, 204, { method: "PATCH", body: { canIssue: false, canRedeem: true } });
  const swapped = await employee.call("/api/auth/session", 200);
  assert.ok(!swapped.canIssue && swapped.canRedeem);
  await manager.call(staffPath, 204, { method: "PATCH", body: { active: false } });
  await employee.call("/api/auth/session", 403);
  await employee.call("/employee", 307, { redirectTo: "/login" });
  await signInEmployee(browser(), permanentPassword, 401);

  await manager.call(staffPath, 204, { method: "PATCH", body: { active: true } });
  await employee.call("/api/auth/session", 403);
  const reenabled = await signInEmployee(employee, permanentPassword);
  assert.ok(!reenabled.canIssue && reenabled.canRedeem);

  const managerDb = createClient(url, publishableKey, clientOptions);
  const { data: managerUser, error: managerLookup } = await admin.auth.admin.getUserById(managerId);
  assert.ok(!managerLookup && managerUser.user?.email);
  const managerSignIn = await managerDb.auth.signInWithPassword({
    email: managerUser.user.email, password: managerPassword,
  });
  assert.ok(!managerSignIn.error);
  const { data: managerContext, error: managerContextError } = await managerDb.rpc("scr02_auth_context").single();
  assert.ok(!managerContextError && managerContext?.session_id);
  const actor = { p_actor: managerId, p_actor_session: managerContext.session_id };
  await verifyScratch({
    admin, managerDb, actor,
    browser, employee, origin,
    signInManager: (client) => client.call("/api/auth/login", 200, {
      method: "POST", body: { username: "synthetic-manager", password: managerPassword },
    }),
  });

  await verifyManager({ admin, actor, manager, managerDb, employee, anonymous: browser() });
  await manager.call(staffPath, 204, { method: "PATCH", body: {
    username: "updated-employee", canIssue: true, canRedeem: true,
  } });
  const combined = await employee.call("/api/auth/session", 200);
  assert.ok(combined.canIssue && combined.canRedeem);
  const changedUsername = (suppliedPassword, status = 200) => browser().call("/api/auth/login", status, {
    method: "POST", body: { username: "updated-employee", password: suppliedPassword },
  });
  await signInEmployee(browser(), permanentPassword, 401);
  await changedUsername(permanentPassword);

  const reset = await manager.call(`${staffPath}/reset-password`, 200, { method: "POST" });
  await employee.call("/api/auth/session", [401, 403]);
  await changedUsername(permanentPassword, 401);
  const resetPending = await employee.call("/api/auth/login", 200, {
    method: "POST", body: { username: "updated-employee", password: reset.temporaryPassword },
  });
  assert.ok(resetPending.mustChangePassword && !resetPending.canRedeem);
  await employee.call("/api/auth/logout", 204, { method: "POST" });
  await employee.call("/api/auth/session", 401);

  await employee.call("/change-password", 307, { redirectTo: "/login" });
  await employee.call("/login", 200, { pageTitle: "تسجيل الدخول" });

  console.log("PASS: actual Supabase Auth, manager bootstrap, staff routes, temporary password, session revocation, and protected page redirects.");
  return { admin, actor, managerPassword };
}

async function verifyPreview({ admin, actor, managerPassword }, hosts) {
  const { data: campaign, error } = await admin.rpc("scr03_publish_version", {
    ...actor, p_campaign: null, p_name: "Synthetic preview links",
    p_starts_at: new Date(Date.now() - 60000).toISOString(), p_ends_at: null,
    p_prizes: [{ tier: "standard", name: "Synthetic voucher", kind: "voucher", value_fils: 1000, quantity: hosts.length }],
  });
  assert.ok(!error && campaign?.campaign_id, error?.message);
  const login = "/api/auth/login";
  const issue = "/api/scratch/issue";
  const credentials = { username: "synthetic-manager", password: managerPassword };
  const external = "outside-preview.vercel.app";
  const denied = { source: `https://${external}`, status: 403 };

  await previewBrowser(external)(login, credentials, denied);
  for (const [index, host] of hosts.entries()) {
    const call = previewBrowser(host);
    await call(login, credentials, denied);
    assert.equal((await call(login, credentials)).role, "manager");
    const invoice = { campaignId: campaign.campaign_id, receiptNumber: `preview-${index}`, netAmountFils: 5000 };
    await call(issue, invoice, denied);
    await call(issue, invoice, { source: `https://${hosts[(index + 1) % hosts.length]}`, status: 403 });
    assert.equal((await call(issue, invoice, { status: 428 })).error, "browser_required");
    const issued = await call(issue, invoice);
    assert.equal(issued.status, "issued");
    assert.match(new URL(issued.open_url).hash, /^#open=[a-f0-9]{64}$/);
    assert.equal(new URL(issued.open_url).origin, `https://${host}`);
    assert.equal(new URL(issued.open_url).pathname, "/scratch");
    assert.equal(issued.qr_data_url, await QRCode.toDataURL(issued.open_url, { errorCorrectionLevel: "M" }));
  }
  console.log("PASS: preview login, secure cookies, issuance and QR on all trusted hosts, and cross-origin rejection.");
}

async function withApp(env, verify) {
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "55330"], {
    env: {
      ...process.env,
      SCRATCH_SUPABASE_URL: url,
      SCRATCH_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      SCRATCH_SUPABASE_SECRET_KEY: secretKey,
      SCRATCH_BROWSER_SIGNING_KEY: randomBytes(32).toString("hex"),
      ...env,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });

  try {
    let ready = false;
    for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
      if (app.exitCode !== null) throw new Error("The local Next.js server exited before becoming ready.");
      ready = await fetch(`${origin}/`, { signal: AbortSignal.timeout(2_000) })
        .then((response) => response.ok, () => false);
      if (!ready) await setTimeout(500);
    }
    if (!ready) throw new Error("The local Next.js server did not become ready.");
    return await verify();
  } finally {
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, "exit");
      app.kill("SIGTERM");
      await exited;
    }
  }
}

const auth = await withApp({ SCRATCH_APP_ORIGIN: origin, VERCEL_ENV: "development" }, verifyAuth);
const hosts = ["scratch-git-feature-team.vercel.app", "scratch-abc123-team.vercel.app", "scratch-test.example"];
await withApp({
  VERCEL_ENV: "preview",
  VERCEL_BRANCH_URL: hosts[0],
  VERCEL_URL: hosts[1],
  SCRATCH_APP_ORIGIN: `https://${hosts[2]}`,
}, () => verifyPreview(auth, hosts));

import "server-only";

import { cache } from "react";

import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { createClient, isAuthApiError, isAuthSessionMissingError, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { problem, usesSecureCookies } from "./http";
import type { Credentials, PasswordChange, StaffPatch } from "./inputs";

interface Access {
  user_id: string;
  session_id: string;
  role: "manager" | "employee";
  must_change_password: boolean;
  can_issue: boolean;
  can_redeem: boolean;
}

export const authCookieName = "scratch-and-win-auth";

const internalEmailDomain = "staff.scratch-and-win.invalid";

function requiredEnv(name: "SCRATCH_SUPABASE_URL" | "SCRATCH_SUPABASE_PUBLISHABLE_KEY" | "SCRATCH_SUPABASE_SECRET_KEY") {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit) {
  const timeout = AbortSignal.timeout(10_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
}

export function serviceClient() {
  return createClient(requiredEnv("SCRATCH_SUPABASE_URL"), requiredEnv("SCRATCH_SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchWithTimeout },
  });
}

async function routeCookies(): Promise<CookieMethodsServer> {
  const jar = await cookies();
  return {
    getAll: () => jar.getAll(),
    setAll: (updates) => {
      for (const { name, value, options } of updates) jar.set(name, value, options);
    },
  };
}

export async function pageCookies(): Promise<CookieMethodsServer> {
  const jar = await cookies();
  return { getAll: () => jar.getAll(), setAll: () => {} };
}

async function sessionClient(cookieMethods?: CookieMethodsServer) {
  return createServerClient(requiredEnv("SCRATCH_SUPABASE_URL"), requiredEnv("SCRATCH_SUPABASE_PUBLISHABLE_KEY"), {
    cookieOptions: {
      name: authCookieName,
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: usesSecureCookies(),
    },
    cookies: cookieMethods ?? await routeCookies(),
    global: { fetch: fetchWithTimeout },
  });
}

export async function hasSignedInUser() {
  const cookieMethods = await routeCookies();
  const authCookies = await cookieMethods.getAll();
  if (!authCookies?.some(({ name }) => name === authCookieName || name.startsWith(`${authCookieName}.`))) {
    return false;
  }

  const client = await sessionClient(cookieMethods);
  const { data, error } = await client.auth.getUser();
  if (isAuthSessionMissingError(error)) return false;
  if (error) problem(403, "staff_session");
  return data.user !== null;
}

async function readAccess(client: SupabaseClient): Promise<Access | null> {
  const { data, error } = await client.rpc("scr02_auth_context").maybeSingle<Access>();
  if (error) problem(502, "auth_unavailable");
  return data;
}

export async function requireAccount(cookieMethods?: CookieMethodsServer) {
  const client = await sessionClient(cookieMethods);
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) problem(401, "authentication_required");

  const access = await readAccess(client);
  if (!access || access.user_id !== data.user.id) problem(403, "account_unavailable");
  return { client, access };
}

// For manager navigation only. Refresh cookies through the SSR client first;
// then pin both independent authorization checks to the same access token.
async function requireManagerNavigationAccount(cookieMethods: CookieMethodsServer) {
  const client = await sessionClient(cookieMethods);
  const { data, error } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) problem(401, "authentication_required");

  // Nothing from getSession() establishes identity or permissions. Auth verifies
  // this token remotely and PostgREST independently checks the live session/role.
  const permissionClient = createClient(requiredEnv("SCRATCH_SUPABASE_URL"), requiredEnv("SCRATCH_SUPABASE_PUBLISHABLE_KEY"), {
    accessToken: async () => token,
    global: { fetch: fetchWithTimeout },
  });
  const [identity, permissions] = await Promise.allSettled([
    client.auth.getUser(token),
    readAccess(permissionClient),
  ]);
  if (identity.status === "rejected") throw identity.reason;
  const { data: verified, error: identityError } = identity.value;
  if (identityError || !verified.user) problem(401, "authentication_required");
  if (permissions.status === "rejected") throw permissions.reason;
  const access = permissions.value;
  if (!access || access.user_id !== verified.user.id) problem(403, "account_unavailable");
  return { client, access };
}

function checkManager(account: Awaited<ReturnType<typeof requireAccount>>) {
  if (account.access.role !== "manager" || account.access.must_change_password) {
    problem(403, "manager_required");
  }
  return account;
}

export async function requireManager(cookieMethods?: CookieMethodsServer) {
  return checkManager(await requireAccount(cookieMethods));
}

// Share the authenticated manager only within the current React server render.
// Proxy and API requests still perform their own fresh authorization.
export const requirePageManager = cache(async () => checkManager(await requireManagerNavigationAccount(await pageCookies())));

function sessionInfo(access: Access) {
  return {
    userId: access.user_id,
    role: access.role,
    mustChangePassword: access.must_change_password,
    canIssue: access.can_issue,
    canRedeem: access.can_redeem,
  };
}

export function actorArgs(access: Access) {
  return { p_actor: access.user_id, p_actor_session: access.session_id };
}

function databaseProblem(code: string): never {
  if (code === "42501") problem(403, "account_unavailable");
  if (code === "P0002") problem(404, "employee_not_found");
  if (code === "23505") problem(409, "username_taken");
  if (code === "55P03") problem(409, "credential_change_in_progress");
  return problem(502, "account_update_failed");
}

export async function login({ username, password }: Credentials) {
  const { data, error } = await serviceClient().from("profiles")
    .select("id,login_email").eq("username", username).maybeSingle<{ id: string; login_email: string }>();
  if (error) problem(502, "auth_unavailable");

  const client = await sessionClient();
  const { data: signedIn, error: loginError } = await client.auth.signInWithPassword({
    email: data?.login_email ?? `unassigned@${internalEmailDomain}`,
    password,
  });
  if (loginError || !signedIn.user) {
    if (loginError?.status === 429) problem(429, "try_again_later");
    if (loginError && (!loginError.status || loginError.status >= 500)) problem(502, "auth_unavailable");
    problem(401, "invalid_credentials");
  }

  const access = await readAccess(client).catch(async (accessError: unknown) => {
    await client.auth.signOut({ scope: "local" });
    throw accessError;
  });
  if (!access || access.user_id !== data?.id || access.user_id !== signedIn.user.id) {
    await client.auth.signOut({ scope: "local" });
    problem(401, "invalid_credentials");
  }

  return sessionInfo(access);
}

export async function session(cookieMethods?: CookieMethodsServer) {
  const { access } = await requireAccount(cookieMethods);
  return sessionInfo(access);
}

export async function managerNavigationSession(cookieMethods: CookieMethodsServer) {
  const { access } = await requireManagerNavigationAccount(cookieMethods);
  return sessionInfo(access);
}

export async function logout() {
  const client = await sessionClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) problem(502, "auth_unavailable");
}

function temporaryPassword() {
  return `Aa1-${randomBytes(24).toString("base64url")}`;
}

export async function createStaff(username: string, displayName: string, canIssue = false, canRedeem = false) {
  const { access } = await requireManager();
  const admin = serviceClient();
  const password = temporaryPassword();

  const { data, error: createError } = await admin.auth.admin.createUser({
    email: `${randomUUID()}@${internalEmailDomain}`, password, email_confirm: true,
  });
  if (createError || !data.user) problem(502, "account_creation_failed");

  const id = data.user.id;
  const { error } = await admin.rpc("scr04_register_staff", {
    ...actorArgs(access), p_target: id, p_username: username, p_display_name: displayName,
    p_can_issue: canIssue, p_can_redeem: canRedeem,
  });
  if (error) {
    // The Auth user may be removed only after verifying the database did not register it.
    const lookup = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
    if (!lookup.error && !lookup.data) await admin.auth.admin.deleteUser(id);
    databaseProblem(error.code);
  }

  return { userId: id, username, displayName, temporaryPassword: password };
}

export type Employee = {
  id: string; username: string; display_name: string | null; active: boolean; must_change_password: boolean;
  staff_permissions: { can_issue: boolean; can_redeem: boolean } | null;
};

export async function listStaff() {
  const { client } = await requireManager();
  return readStaff(client);
}

export async function listStaffForPage() {
  const { client } = await requirePageManager();
  return readStaff(client);
}

async function readStaff(client: SupabaseClient) {
  const employees: Employee[] = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await client.from("profiles")
      .select("id,username,display_name,active,must_change_password,staff_permissions(can_issue,can_redeem)")
      .eq("role", "employee").order("username").range(start, start + 499).returns<Employee[]>();
    if (error) problem(502, "account_lookup_failed");
    employees.push(...data);
    if (data.length < 500) return { employees };
  }
}

export async function updateStaff(id: string, patch: StaffPatch) {
  const { access } = await requireManager();
  const { error } = await serviceClient().rpc("scr04_edit_staff", {
    ...actorArgs(access), p_target: id, p_active: patch.active,
    p_can_issue: patch.canIssue, p_can_redeem: patch.canRedeem,
    p_display_name: patch.displayName, p_username: patch.username,
  });
  if (error) databaseProblem(error.code);
}

async function modifyCredentials(
  actor: Access,
  target: string,
  reset: boolean,
  change: (admin: SupabaseClient) => Promise<{ error: unknown }>,
) {
  const admin = serviceClient();
  const { data: operation, error: beginError } = await admin.rpc("scr02_begin_credential_change", {
    ...actorArgs(actor), p_target: target, p_reset: reset,
  });
  if (beginError) databaseProblem(beginError.code);
  if (typeof operation !== "string") problem(502, "account_update_failed");

  const { error } = await change(admin);
  // Auth may have committed when the transport fails. Keep the account locked for recovery.
  if (error && (!isAuthApiError(error) || !error.status || error.status >= 500 || error.status === 408)) {
    problem(502, "credential_recovery_required");
  }

  const { error: finishError } = await admin.rpc("scr02_finish_credential_change", {
    p_actor: actor.user_id, p_target: target, p_operation: operation,
    p_reset: reset, p_succeeded: !error,
  });
  if (finishError) problem(502, "credential_recovery_required");
  if (error) problem(reset ? 502 : 400, reset ? "password_reset_failed" : "password_change_rejected");
}

export async function resetStaffPassword(id: string) {
  const { access } = await requireManager();
  const password = temporaryPassword();
  await modifyCredentials(access, id, true, (admin) => admin.auth.admin.updateUserById(id, { password }));
  return { temporaryPassword: password };
}

export async function changePassword({ currentPassword, newPassword }: PasswordChange) {
  const { client, access } = await requireAccount();
  if (!access.must_change_password) problem(403, "temporary_password_required");

  await modifyCredentials(access, access.user_id, false, () => client.auth.updateUser({
    current_password: currentPassword,
    password: newPassword,
  }));
  // The database cutoff already invalidates this session, regardless of logout outcome.
  await client.auth.signOut({ scope: "local" });
}

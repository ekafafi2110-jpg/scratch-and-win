import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonBody, mutation, problem, query, usesSecureCookies } from "./http";

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("VERCEL_BRANCH_URL", undefined);
  vi.stubEnv("VERCEL_URL", undefined);
  vi.stubEnv("SCRATCH_APP_ORIGIN", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("auth route boundaries", () => {
  it("rejects cross-origin mutations before credentials are handled", async () => {
    vi.stubEnv("SCRATCH_APP_ORIGIN", "https://scratch.example");
    const request = new Request("https://scratch.example/api/auth/login", {
      method: "POST",
      headers: { origin: "https://other.example" },
    });
    const handler = vi.fn();

    const response = await mutation(request, handler);
    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("accepts same-origin JSON and marks sensitive responses as non-cacheable", async () => {
    vi.stubEnv("SCRATCH_APP_ORIGIN", "https://scratch.example");
    const request = new Request("https://scratch.example/api/staff", {
      method: "POST",
      headers: { origin: "https://scratch.example", "content-type": "application/json" },
      body: JSON.stringify({ username: "synthetic" }),
    });

    const response = await mutation(request, async () => ({ received: await jsonBody(request) }));
    expect(await response.json()).toEqual({ received: { username: "synthetic" } });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("returns stable errors without returning internal exception details", async () => {
    const denied = await query(async () => problem(403, "manager_required"));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "manager_required" });

    const failed = await query(async () => { throw new Error("internal details"); });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "internal_error" });
  });
});

describe("trusted deployment origins", () => {
  const branch = "scratch-git-feature-team.vercel.app";
  const deployment = "scratch-abc123-team.vercel.app";
  const fixed = "scratch-test.example";
  const run = (origin: string | null, host: string, handler = vi.fn(async (url: URL) => url.origin)) =>
    mutation(new Request("http://127.0.0.1/api/scratch/issue", {
      method: "POST",
      headers: { ...(origin === null ? {} : { origin }), host, "x-forwarded-host": branch },
    }), handler);

  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_BRANCH_URL", branch);
    vi.stubEnv("VERCEL_URL", deployment);
  });

  it.each([branch, deployment, fixed])("selects the matching HTTPS origin for %s", async (host) => {
    if (host === fixed) vi.stubEnv("SCRATCH_APP_ORIGIN", `https://${fixed}`);
    const response = await run(`https://${host}`, host);
    expect(response.status).toBe(200);
    expect(await response.json()).toBe(`https://${host}`);
    expect(usesSecureCookies()).toBe(true);
  });

  it("keeps the fixed HTTPS origin available without the generated URLs", async () => {
    vi.stubEnv("SCRATCH_APP_ORIGIN", `https://${fixed}`);
    vi.stubEnv("VERCEL_BRANCH_URL", undefined);
    vi.stubEnv("VERCEL_URL", undefined);
    expect((await run(`https://${fixed}`, fixed)).status).toBe(200);
  });

  it.each([
    ["https://unrelated.vercel.app", "unrelated.vercel.app"],
    [`https://${branch}`, "unrelated.example"],
    [`https://${branch}`, deployment],
    [`https://${branch}`, ""],
    [`https://${branch}.outside.example`, branch],
    [`http://${branch}`, branch],
    [`https://${branch}:444`, branch],
    [`https://${branch}/path`, branch],
    [`https://${branch}, https://${deployment}`, branch],
    ["null", branch],
    [null, branch],
  ])("rejects Origin %s with Host %s before the handler", async (origin, host) => {
    const handler = vi.fn();
    const response = await run(origin, host, handler);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "origin_denied" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps the explicit production origin and rejects Vercel aliases there", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SCRATCH_APP_ORIGIN", "https://production.example");
    expect((await run("https://production.example", "production.example")).status).toBe(200);
    expect((await run(`https://${branch}`, branch)).status).toBe(403);
    expect((await run(`https://${deployment}`, deployment)).status).toBe(403);
    vi.stubEnv("SCRATCH_APP_ORIGIN", undefined);
    expect((await run(`https://${deployment}`, deployment)).status).toBe(500);
  });

  it("retains loopback HTTP locally and requires HTTPS in previews", async () => {
    vi.stubEnv("SCRATCH_APP_ORIGIN", "http://localhost:3000");
    expect((await run("http://localhost:3000", "localhost:3000")).status).toBe(403);
    vi.stubEnv("VERCEL_ENV", undefined);
    expect((await run("http://localhost:3000", "localhost:3000")).status).toBe(200);
    expect(usesSecureCookies()).toBe(false);
  });
});

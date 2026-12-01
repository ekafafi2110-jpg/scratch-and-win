import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonBody, mutation, problem, query } from "./http";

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

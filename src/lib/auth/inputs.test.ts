import { describe, expect, it } from "vitest";
import { normalizeUsername, parsePasswordChange, parseStaffPatch } from "./inputs";

describe("account inputs", () => {
  it("normalizes usernames without changing passwords", () => {
    expect(normalizeUsername("  MANAGER.1  ")).toBe("manager.1");
    expect(normalizeUsername("موظف-١")).toBe("موظف-١");
    expect(normalizeUsername("a@b.example")).toBeNull();
    expect(parsePasswordChange({ currentPassword: " current ", newPassword: " new password " }))
      .toEqual({ currentPassword: " current ", newPassword: " new password " });
  });

  it("requires a different permanent password and enforces the provider byte limit", () => {
    const currentPassword = "Existing-password";
    expect(parsePasswordChange({ currentPassword, newPassword: currentPassword })).toBeNull();
    expect(parsePasswordChange({ currentPassword, newPassword: "ص".repeat(37) })).toBeNull();
  });

  it("accepts separate permission changes including explicit false", () => {
    expect(parseStaffPatch({ canIssue: false })).toEqual({ canIssue: false });
    expect(parseStaffPatch({ canRedeem: true })).toEqual({ canRedeem: true });
    expect(parseStaffPatch({ canIssue: true, role: "manager" })).toBeNull();
    expect(parseStaffPatch({})).toBeNull();
  });
});

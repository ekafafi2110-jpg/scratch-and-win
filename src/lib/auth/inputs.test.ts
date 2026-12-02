import { describe, expect, it } from "vitest";
import { normalizeUsername, parsePasswordChange, parseStaffDisplayName, parseStaffPatch } from "./inputs";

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

  it("trims employee names without changing their content or case", () => {
    expect(parseStaffDisplayName({ username: "employee", displayName: "  سارة أحمد  " })).toBe("سارة أحمد");
    expect(parseStaffPatch({ displayName: "  Sara Ahmed ", canIssue: false }))
      .toEqual({ displayName: "Sara Ahmed", canIssue: false });
    expect(parseStaffPatch({ displayName: "Sara", username: " Replacement " }))
      .toEqual({ displayName: "Sara", username: "replacement" });
    expect(parseStaffPatch({ username: "!" })).toBeNull();
    expect(parseStaffDisplayName({ displayName: "𐐀".repeat(100) })).toBe("𐐀".repeat(100));
  });

  it.each([undefined, null, 42, "", " \u00a0 ", "Sara\nAhmed", "\ud800", "أ".repeat(101)])(
    "rejects an invalid employee name (%j) for creation and editing",
    (displayName) => {
      expect(parseStaffDisplayName({ displayName })).toBeNull();
      expect(parseStaffPatch({ displayName })).toBeNull();
    },
  );
});

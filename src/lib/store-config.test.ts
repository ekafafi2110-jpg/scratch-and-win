import { describe, expect, it } from "vitest";
import { getStoreName } from "@/lib/store-config";

describe("getStoreName", () => {
  it("returns a configured store label after trimming whitespace", () => {
    expect(getStoreName("  متجر النخيل  ")).toBe("متجر النخيل");
  });

  it("uses the generic default when the label is missing or blank", () => {
    expect(getStoreName(undefined)).toBe("متجر تجريبي");
    expect(getStoreName("   ")).toBe("متجر تجريبي");
  });
});

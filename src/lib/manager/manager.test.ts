import { describe, expect, it } from "vitest";
import { canPublish, newDraft, parseDraft, type CampaignDraft, type Prize } from "./campaign";
import { decimalUnits, localToday, parseHours, showHours } from "./presentation";
import { ledgerFilters } from "./report";

const voucher: Prize = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "قسيمة",
  kind: "voucher",
  valueFils: 1255,
  discountBasisPoints: null,
  costFils: null,
  imagePath: null,
};

describe("manager campaign draft", () => {
  const draft: CampaignDraft = {
    ...newDraft,
    prizes: [voucher],
    counts: { standard: 2, premium: 1 },
    allocations: [
      { tier: "standard", prizeId: voucher.id, quantity: 2, reserveQuantity: 1 },
      { tier: "premium", prizeId: voucher.id, quantity: 1, reserveQuantity: 0 },
    ],
  };

  it("accepts one prize in both tiers and excludes sealed reserve from the advertised counts", () => {
    expect(parseDraft(draft)).toEqual(draft);
    expect(canPublish(draft)).toBe(true);
    expect(canPublish({ ...draft, counts: { standard: 3, premium: 1 } })).toBe(false);
    expect(canPublish({ ...draft, counts: { standard: 2, premium: 0 } })).toBe(false);
  });

  it("rejects missing definitions, duplicate allocations and overlapping thresholds", () => {
    expect(parseDraft({ ...draft, prizes: [] })).toBeNull();
    expect(parseDraft({ ...draft, allocations: [...draft.allocations, draft.allocations[0]] })).toBeNull();
    expect(parseDraft({ ...draft, settings: { ...draft.settings, premiumMinimumFils: 5000 } })).toBeNull();
  });

  it("keeps free-item images and cost optional while enforcing their prize type", () => {
    const imagePath = "scr04/prize.webp";
    expect(parseDraft({ ...draft, prizes: [{ ...voucher, kind: "free_item", valueFils: null, imagePath, costFils: 0 }] }))
      .not.toBeNull();
    expect(parseDraft({ ...draft, prizes: [{ ...voucher, imagePath, costFils: 10 }] })).toBeNull();
  });
});

describe("manager input formatting", () => {
  it("parses Arabic and Latin input to exact fils and rejects excess precision", () => {
    expect(decimalUnits("٤٫٩٩٩", 3)).toBe(4999);
    expect(decimalUnits("10.010", 3)).toBe(10010);
    expect(decimalUnits("1.2345", 3)).toBeNaN();
  });

  it("round-trips stored card seconds through the hours field", () => {
    expect(showHours(86400)).toBe("24");
    expect(parseHours("١٫٥")).toBe(5400);
    for (const seconds of [1, 59, 3601, 86401, 2_147_483_647]) {
      expect(parseHours(showHours(seconds))).toBe(seconds);
    }
    for (const invalid of ["0", "-1", "0.000001", "1.0000001", "9999999", ""]) {
      expect(parseHours(invalid)).toBeNaN();
    }
  });

  it("defaults to today in Amman and validates inclusive date ranges", () => {
    expect(ledgerFilters(new URLSearchParams())).toMatchObject({ from: localToday(), to: localToday(), mode: "issues", valid: true });
    expect(ledgerFilters(new URLSearchParams("period=range&from=2026-02-30&to=2026-03-01")).valid).toBe(false);
    expect(ledgerFilters(new URLSearchParams("period=range&from=2026-03-01&to=2026-03-01&mode=redemptions&q=INV"))).toMatchObject({
      from: "2026-03-01", to: "2026-03-01", mode: "redemptions", search: "INV", valid: true,
    });
  });
});

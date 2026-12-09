import { describe, expect, it } from "vitest";
import { campaignStatus, canPublish, currentCampaign, newDraft, parseDraft, parseSettings, type Campaign, type CampaignDraft, type Prize } from "./campaign";
import { campaignPeriod, decimalUnits, displayDate, displayPercent, localToday, money, parseHours, showHours } from "./presentation";
import { ledgerFilters, ledgerQuery, pageSize, validLedgerSnapshot } from "./report";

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
      { tier: "standard", prizeId: voucher.id, quantity: 2, reserveQuantity: 0 },
      { tier: "premium", prizeId: voucher.id, quantity: 1, reserveQuantity: 0 },
    ],
  };

  it("accepts one prize in both tiers and refuses to publish legacy reserve", () => {
    expect(parseDraft(draft)).toEqual(draft);
    expect(canPublish(draft)).toBe(true);
    const legacy = { ...draft, allocations: draft.allocations.map(row => ({ ...row, reserveQuantity: 1 })) };
    expect(parseDraft(legacy)).toEqual(legacy);
    expect(canPublish(legacy)).toBe(false);
    expect(canPublish({ ...draft, counts: { standard: 3, premium: 1 } })).toBe(false);
    expect(canPublish({ ...draft, counts: { standard: 2, premium: 0 } })).toBe(false);
  });

  it("preserves null and zero renewal limits and safely defaults old drafts", () => {
    const legacy = { ...newDraft.settings, renewalEnabled: undefined, renewalLimit: undefined };
    expect(parseSettings(legacy)).toMatchObject({ renewalEnabled: false, renewalLimit: null });
    for (const limit of [null, 0, 1, 3]) {
      expect(parseSettings({ ...legacy, renewalEnabled: true, renewalLimit: limit })?.renewalLimit).toBe(limit);
    }
    for (const invalid of [-1, 1.5, "3", 2_147_483_648]) {
      expect(parseSettings({ ...legacy, renewalLimit: invalid })).toBeNull();
    }
    expect(parseSettings({ ...legacy, renewalEnabled: "true" })).toBeNull();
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

  it("validates the campaign, status and issue class shared by the ledger and Excel", () => {
    expect(ledgerFilters(new URLSearchParams("campaign=bad&status=issued")).valid).toBe(false);
    expect(ledgerFilters(new URLSearchParams("status=constructor&issue=exceptional")).valid).toBe(false);
    expect(ledgerFilters(new URLSearchParams("campaign=05b00000-0000-0000-0000-000000000004&status=cancelled&issue=exceptional")))
      .toMatchObject({ valid: true, campaign: "05b00000-0000-0000-0000-000000000004", status: "cancelled", issueClass: "exceptional" });
  });

  it("defaults to today in Amman and validates inclusive date ranges", () => {
    expect(ledgerFilters(new URLSearchParams())).toMatchObject({ from: localToday(), to: localToday(), mode: "issues", valid: true });
    expect(ledgerFilters(new URLSearchParams("period=range&from=2026-02-30&to=2026-03-01")).valid).toBe(false);
    expect(ledgerFilters(new URLSearchParams("period=range&from=2026-03-01&to=2026-03-01&mode=redemptions&q=INV"))).toMatchObject({
      from: "2026-03-01", to: "2026-03-01", mode: "redemptions", search: "INV", valid: true,
    });
  });

  it("keeps applied filters across ledger navigation and resets pagination for export", () => {
    const filters = ledgerFilters(new URLSearchParams({
      campaign: "05b00000-0000-0000-0000-000000000004", status: "redeemed", issue: "ordinary",
      period: "range", from: "2026-03-01", to: "2026-03-03", q: " INV-42 ", page: "3",
    }));
    const next = { ...filters, mode: "redemptions" as const };
    expect(ledgerFilters(ledgerQuery(next))).toEqual(next);
    expect(ledgerFilters(ledgerQuery({ ...next, page: 1 }))).toEqual({ ...next, page: 1 });
  });
});

describe("campaign schedule and display", () => {
  it("selects the active schedule at its start and excludes paused and cancelled campaigns", () => {
    const starts_at = "2026-12-02T09:00:00Z";
    const ends_at = "2026-12-03T09:00:00Z";
    const active: Campaign = { id: "active", name: "Active", starts_at, ends_at, issuance_paused: false, cancelled_at: null };
    const paused = { ...active, id: "paused", issuance_paused: true };
    const cancelled = { ...paused, id: "cancelled", cancelled_at: ends_at };
    const upcoming = { ...active, id: "next", starts_at: ends_at, ends_at: null };
    expect(currentCampaign([upcoming, paused, cancelled, active], Date.parse(starts_at))).toBe(active);
    expect(currentCampaign([active, upcoming], Date.parse(ends_at))).toBe(upcoming);
    expect(currentCampaign([paused, cancelled], Date.parse(starts_at))).toBeUndefined();
  });

  it("labels current, future, ended, paused and permanently cancelled schedules", () => {
    const base: Campaign = { id: "1", name: "Campaign", starts_at: "2026-12-02T10:00:00Z",
      ends_at: "2026-12-02T12:00:00Z", issuance_paused: false, cancelled_at: null };
    const now = Date.parse("2026-12-02T11:00:00Z");
    expect(campaignStatus(base, now)).toBe("فعالة");
    expect(campaignStatus({ ...base, starts_at: "2026-12-02T12:00:00Z" }, now)).toBe("مجدولة");
    expect(campaignStatus({ ...base, ends_at: "2026-12-02T10:30:00Z" }, now)).toBe("منتهية");
    expect(campaignStatus({ ...base, issuance_paused: true }, now)).toBe("موقوفة مؤقتًا");
    expect(campaignStatus({ ...base, issuance_paused: true, cancelled_at: base.ends_at }, now)).toBe("ملغاة");
  });

  it("formats amounts, percentages, dates and Amman periods with Latin digits", () => {
    const start = "2026-12-01T21:05:00Z";
    expect(money(5250)).toBe("5.250 د.أ");
    expect(displayPercent(15)).toBe("15%");
    expect(displayDate(start)).toBe("02/12/2026");
    expect(campaignPeriod(start, "2026-12-02T12:15:00Z"))
      .toBe("من 02/12/2026 00:05 إلى 02/12/2026 15:15 (بتوقيت عمّان)");
    expect(campaignPeriod(start, null)).toBe("من 02/12/2026 00:05 إلى أجل مفتوح (بتوقيت عمّان)");
  });
});

describe("ledger batch snapshots", () => {
  it("keeps the batch size at twenty and validates the optional snapshot for paging and export", () => {
    expect(pageSize).toBe(20);
    expect(validLedgerSnapshot(undefined)).toBe(true);
    expect(validLedgerSnapshot(new Date(Date.now() - 60_000).toISOString())).toBe(true);
    expect(validLedgerSnapshot(new Date(Date.now() + 60_000).toISOString())).toBe(false);
    expect(validLedgerSnapshot("2026-12-01")).toBe(false);
    expect(validLedgerSnapshot("2026-12-01Tinvalid")).toBe(false);
  });
});

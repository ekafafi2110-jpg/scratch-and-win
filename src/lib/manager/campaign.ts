import { isAccountId } from "@/lib/auth/inputs";

export const tiers = ["standard", "premium"] as const;
export type Tier = typeof tiers[number];
export const tierNames = { standard: "الفضية", premium: "الذهبية" };

export const prizeKinds = {
  percentage_discount: "خصم نسبي",
  voucher: "قسيمة مالية",
  free_item: "صنف مجاني",
};
export type PrizeKind = keyof typeof prizeKinds;
export type Prize = {
  id: string;
  name: string;
  kind: PrizeKind;
  valueFils: number | null;
  discountBasisPoints: number | null;
  costFils: number | null;
  imagePath: string | null;
};
type Allocation = { prizeId: string; tier: Tier; quantity: number; reserveQuantity: number };
export type Settings = {
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  standardMinimumFils: number;
  premiumMinimumFils: number;
  scratchSeconds: number;
  warningPercent: number;
  criticalPercent: number;
  releaseUnrevealedStock: boolean;
  renewalEnabled: boolean;
  renewalLimit: number | null;
};
export type CampaignDraft = {
  settings: Settings;
  prizes: Prize[];
  counts: Record<Tier, number>;
  allocations: Allocation[];
};
export type Campaign = {
  id: string;
  name: string;
  starts_at: string | null;
  ends_at: string | null;
  issuance_paused: boolean;
  cancelled_at: string | null;
};
export function currentCampaign(campaigns: Campaign[], now = Date.now()) {
  return campaigns.find(campaign => !campaign.cancelled_at && !campaign.issuance_paused
    && campaign.starts_at && Date.parse(campaign.starts_at) <= now
    && (!campaign.ends_at || Date.parse(campaign.ends_at) > now));
}

export function campaignHasEnded(campaign: Campaign, now = Date.now()) {
  return campaign.ends_at !== null && Date.parse(campaign.ends_at) <= now;
}

export function campaignStatus(campaign: Campaign, now = Date.now()) {
  if (campaign.cancelled_at) return "ملغاة";
  if (campaign.issuance_paused) return "موقوفة مؤقتًا";
  if (campaign.starts_at && Date.parse(campaign.starts_at) > now) return "مجدولة";
  if (campaignHasEnded(campaign, now)) return "منتهية";
  return "فعالة";
}

export type CampaignWorkspace = {
  content: CampaignDraft;
  version: number;
  revision: string | null;
  imageUrls: Record<string, string>;
  policyId: number | null;
  legacyReserveDraft: boolean;
};

export const newDraft: CampaignDraft = {
  settings: {
    name: "اكشط واربح", startsAt: null, endsAt: null, standardMinimumFils: 5000,
    premiumMinimumFils: 10000, scratchSeconds: 86400, warningPercent: 20, criticalPercent: 10,
    releaseUnrevealedStock: true, renewalEnabled: false, renewalLimit: null,
  },
  prizes: [], counts: { standard: 0, premium: 0 }, allocations: [],
};

export const maxFils = 2_147_483_647;
export const maxSlots = 100_000;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function textValue(value: unknown, limit: number) {
  return typeof value === "string" && value.trim() && value.trim().length <= limit && !/[\p{Cc}\p{Cs}]/u.test(value)
    ? value.trim() : null;
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function localDateTime(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false;
  const date = new Date(value + "Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 16) === value;
}

export function parseSettings(value: unknown): Settings | null {
  const v = object(value);
  const name = textValue(v?.name, 100);
  if (!v || !name || !localDateTime(v.startsAt) || !localDateTime(v.endsAt)
    || (v.endsAt && (!v.startsAt || v.endsAt <= v.startsAt))
    || !integer(v.standardMinimumFils, 1, maxFils)
    || !integer(v.premiumMinimumFils, v.standardMinimumFils + 1, maxFils)
    || !integer(v.scratchSeconds, 1, maxFils)
    || !integer(v.warningPercent, 1, 100) || !integer(v.criticalPercent, 1, v.warningPercent)
    || typeof v.releaseUnrevealedStock !== "boolean"
    || (v.renewalEnabled !== undefined && typeof v.renewalEnabled !== "boolean")
    || (v.renewalLimit != null && !integer(v.renewalLimit, 0, maxFils))) return null;
  const { startsAt, endsAt, standardMinimumFils, premiumMinimumFils, scratchSeconds,
    warningPercent, criticalPercent, releaseUnrevealedStock } = v;
  return { name, startsAt, endsAt, standardMinimumFils, premiumMinimumFils,
    scratchSeconds, warningPercent, criticalPercent, releaseUnrevealedStock,
    renewalEnabled: v.renewalEnabled === true, renewalLimit: v.renewalLimit ?? null };
}

function parsePrize(value: unknown): Prize | null {
  const v = object(value);
  const name = textValue(v?.name, 100);
  if (!v || !name || typeof v.id !== "string" || !isAccountId(v.id)) return null;
  const { id, kind, valueFils, discountBasisPoints, costFils, imagePath } = v;
  if (kind === "voucher" && integer(valueFils, 1, maxFils)
    && discountBasisPoints === null && costFils === null && imagePath === null) {
    return { id, name, kind, valueFils, discountBasisPoints, costFils, imagePath };
  }
  if (kind === "percentage_discount" && integer(discountBasisPoints, 1, 10000)
    && valueFils === null && costFils === null && imagePath === null) {
    return { id, name, kind, valueFils, discountBasisPoints, costFils, imagePath };
  }
  if (kind === "free_item" && valueFils === null && discountBasisPoints === null
    && (costFils === null || integer(costFils, 0, maxFils))
    && (imagePath === null || (typeof imagePath === "string" && imagePath.length <= 256
      && imagePath.split("/").every(segment => segment && segment !== "." && segment !== ".." && !/[\\%?#\p{Cc}]/u.test(segment))))) {
    return { id, name, kind, valueFils, discountBasisPoints, costFils, imagePath };
  }
  return null;
}

export function parseDraft(input: unknown): CampaignDraft | null {
  const v = object(input);
  const settings = parseSettings(v?.settings);
  const counts = object(v?.counts);
  if (!settings || !counts || !integer(counts.standard, 0, maxSlots) || !integer(counts.premium, 0, maxSlots)
    || !Array.isArray(v?.prizes) || v.prizes.length > 200 || !Array.isArray(v.allocations) || v.allocations.length > 400) return null;

  const prizes: Prize[] = [];
  const ids = new Set<string>();
  for (const item of v.prizes) {
    const prize = parsePrize(item);
    if (!prize || ids.has(prize.id)) return null;
    ids.add(prize.id);
    prizes.push(prize);
  }

  const allocations: Allocation[] = [];
  const allocated = new Set<string>();
  for (const item of v.allocations) {
    const row = object(item);
    if (!row || (row.tier !== "standard" && row.tier !== "premium")
      || typeof row.prizeId !== "string" || !ids.has(row.prizeId)
      || !integer(row.quantity, 0, maxSlots) || !integer(row.reserveQuantity, 0, maxSlots)) return null;
    const allocationKey = row.tier + row.prizeId;
    if (allocated.has(allocationKey)) return null;
    allocated.add(allocationKey);
    const { tier, prizeId, quantity, reserveQuantity } = row;
    allocations.push({ tier, prizeId, quantity, reserveQuantity });
  }

  return { settings, prizes, allocations, counts: { standard: counts.standard, premium: counts.premium } };
}

export function allocationTotal(draft: CampaignDraft, tier: Tier) {
  return draft.allocations.reduce((sum, row) => sum + (row.tier === tier ? row.quantity : 0), 0);
}

export function canPublish(draft: CampaignDraft) {
  return draft.allocations.length > 0
    && draft.allocations.every(row => row.quantity > 0 && row.reserveQuantity === 0)
    && draft.allocations.reduce((sum, row) => sum + row.quantity, 0) <= maxSlots
    && tiers.every(tier => allocationTotal(draft, tier) === draft.counts[tier]);
}

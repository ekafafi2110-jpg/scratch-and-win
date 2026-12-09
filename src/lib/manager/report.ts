import type { tierNames } from "./campaign";
import { cardStates, localToday, type CardState } from "./presentation";

export type LedgerRow = {
  id: string;
  status: CardState;
  original_status: string;
  issued_at: string;
  issue_kind?: IssueKind;
  tier?: keyof typeof tierNames;
  purchased_on?: string | null;
  purchased_at?: string | null;
  issue_receipt: string;
  issue_amount_fils: number;
  issuer: string;
  redeemed_at: string | null;
  redeem_receipt: string | null;
  redeemer: string | null;
  applied_amount_fils: number | null;
  purchase_net_fils: number | null;
  eligible_amount_fils: number | null;
  campaign_name: string;
  prize_name: string | null;
};
type IssueKind = "ordinary" | "previous" | "exceptional" | "legacy_exceptional";
const issueKinds: Record<IssueKind, string> = {
  ordinary: "إصدار عادي", previous: "فاتورة سابقة", exceptional: "إصدار استثنائي",
  legacy_exceptional: "تسوية استحقاق قديم",
};
export const isExceptional = (kind?: IssueKind) => kind === "exceptional" || kind === "legacy_exceptional";
export const ledgerStatuses = { ...cardStates, cancelled: "ملغاة" };
export const issueClasses = { ordinary: "عادي", exceptional: "استثنائي" };
export const issueKindLabel = (kind: IssueKind = "ordinary") => issueKinds[kind];

export type Ledger = { count: number; amountFils: number; rows: LedgerRow[]; asOf: string };
export const pageSize = 20;

export function validLedgerSnapshot(asOf: string | undefined) {
  return !asOf || (/^\d{4}-\d{2}-\d{2}T/.test(asOf) && Date.parse(asOf) <= Date.now());
}

function isDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01") return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function ledgerFilters(params: URLSearchParams) {
  const mode = params.get("mode") === "redemptions" ? "redemptions" : "issues";
  const today = localToday();
  const requestedFrom = params.get("from");
  const requestedTo = params.get("to");
  const period = params.get("period") === "range";
  const campaign = params.get("campaign") || null;
  const status = params.get("status") || null;
  const issueClass = params.get("issue") || null;
  const valid = (!period || (isDate(requestedFrom) && isDate(requestedTo) && requestedFrom <= requestedTo))
    && (!campaign || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(campaign))
    && (!status || Object.hasOwn(ledgerStatuses, status))
    && (!issueClass || Object.hasOwn(issueClasses, issueClass));
  const from = period && isDate(requestedFrom) ? requestedFrom : today;
  const to = period && isDate(requestedTo) ? requestedTo : today;
  const search = (params.get("q") ?? "").trim().slice(0, 128);
  const requestedPage = Number(params.get("page"));
  const page = Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 1_000_000
    ? requestedPage : 1;
  return { mode, from, to, search, page, period, valid, campaign, status, issueClass };
}

export function ledgerQuery(filters: ReturnType<typeof ledgerFilters>) {
  const query = new URLSearchParams({ mode: filters.mode });
  if (filters.period) {
    query.set("period", "range");
    query.set("from", filters.from);
    query.set("to", filters.to);
  }
  if (filters.campaign) query.set("campaign", filters.campaign);
  if (filters.status) query.set("status", filters.status);
  if (filters.issueClass) query.set("issue", filters.issueClass);
  if (filters.search) query.set("q", filters.search);
  if (filters.page > 1) query.set("page", String(filters.page));
  return query;
}

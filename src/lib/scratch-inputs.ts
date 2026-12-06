import { problem } from "./auth/http";

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const scratchTokenPattern = /^[a-f0-9]{64}$/;

export function parseShortCardNumber(value: unknown) {
  if (typeof value !== "string") return null;
  const number = value.trim();
  return /^[a-f0-9]{8}$/i.test(number) ? number.toUpperCase() : null;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) problem(400, "invalid_input");
  return value as Record<string, unknown>;
}

function integer(value: unknown, maximum: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > maximum) {
    problem(400, "invalid_input");
  }
  return value;
}

function receipt(value: unknown) {
  if (typeof value !== "string") problem(400, "invalid_input");
  const normalized = value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (!normalized || [...normalized].length > 128 || /\p{Cc}/u.test(normalized)) problem(400, "invalid_input");
  return normalized;
}

function token(value: unknown) {
  if (typeof value !== "string" || !scratchTokenPattern.test(value)) problem(400, "invalid_input");
  return value;
}

export function issueInput(value: unknown) {
  const { campaignId, receiptNumber, netAmountFils } = object(value);
  if (typeof campaignId !== "string" || !uuidPattern.test(campaignId)) problem(400, "invalid_input");
  return { campaignId, receiptNumber: receipt(receiptNumber), netAmountFils: integer(netAmountFils, 2147483647) };
}

export function workplaceIssueInput(value: unknown) {
  const input = object(value);
  if (input.recoverOnly !== undefined && typeof input.recoverOnly !== "boolean") problem(400, "invalid_input");
  return {
    receiptNumber: receipt(input.receiptNumber),
    netAmountFils: integer(input.netAmountFils, 2147483647),
    recoverOnly: input.recoverOnly === true,
  };
}

export function previousIssueInput(value: unknown) {
  const { receiptNumber, netAmountFils, purchaseDate, purchaseLocal, verifiedReceipt } = object(value);
  if (verifiedReceipt !== true) problem(400, "receipt_verification_required");
  const invoice = { receiptNumber: receipt(receiptNumber), netAmountFils: integer(netAmountFils, 2147483647) };
  if (purchaseDate !== undefined) {
    if (purchaseLocal !== undefined || typeof purchaseDate !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(purchaseDate)) {
      problem(400, "invalid_purchase_date");
    }
    const parsed = new Date(purchaseDate);
    if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== purchaseDate) {
      problem(400, "invalid_purchase_date");
    }
    return { ...invoice, purchaseDate };
  }
  if (typeof purchaseLocal !== "string" || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(purchaseLocal)) {
    problem(400, "invalid_purchase_time");
  }
  const date = new Date(purchaseLocal + "Z");
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, purchaseLocal.length) !== purchaseLocal) {
    problem(400, "invalid_purchase_time");
  }
  return { ...invoice, purchaseLocal };
}

export function customerInput(value: unknown) {
  const input = object(value);
  return {
    token: token(input.token),
    progressBasisPoints: input.progressBasisPoints == null ? null : integer(input.progressBasisPoints, 10000),
  };
}

export function redeemInput(value: unknown) {
  const input = object(value);
  if (input.action !== "quote" && input.action !== "confirm") problem(400, "invalid_input");
  const confirm = input.action === "confirm";
  const receiptNumber = input.receiptNumber == null ? null : receipt(input.receiptNumber);
  if (confirm && receiptNumber === null) problem(400, "receipt_required");
  const eligibleAmountFils = input.eligibleAmountFils == null ? null : integer(input.eligibleAmountFils, 2147483647);
  const purchaseNetFils = input.purchaseNetFils == null ? eligibleAmountFils : integer(input.purchaseNetFils, 2147483647);
  if (eligibleAmountFils !== null && purchaseNetFils !== null && eligibleAmountFils > purchaseNetFils) {
    problem(400, "invalid_input");
  }
  const cardNumber = parseShortCardNumber(input.cardNumber);
  if (input.cardNumber !== undefined && (!cardNumber || input.token !== undefined)) problem(400, "invalid_input");
  const reference = cardNumber ? { cardNumber } : { token: token(input.token) };
  return {
    ...reference,
    confirm,
    receiptNumber,
    eligibleAmountFils,
    purchaseNetFils,
  };
}

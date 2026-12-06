import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import QRCode from "qrcode";
import { actorArgs, hasSignedInUser, requireAccount, serviceClient } from "./auth/server";
import { jsonBody, mutation, problem, usesSecureCookies } from "./auth/http";
import { customerInput, issueInput, previousIssueInput, redeemInput, scratchTokenPattern, workplaceIssueInput } from "./scratch-inputs";

async function browserIdentity() {
  const secure = usesSecureCookies();
  const name = secure ? "__Host-scratch-browser" : "scratch-browser";
  const key = process.env.SCRATCH_BROWSER_SIGNING_KEY;
  if (!key || !scratchTokenPattern.test(key)) throw new Error("Missing or invalid SCRATCH_BROWSER_SIGNING_KEY");
  const sign = (nonce: string) => createHmac("sha256", Buffer.from(key, "hex"))
    .update("scratch-and-win:browser:" + nonce).digest();

  const jar = await cookies();
  const cookie = jar.get(name)?.value.match(/^([a-f0-9]{64})\.([a-f0-9]{64})$/);
  if (cookie && timingSafeEqual(sign(cookie[1]), Buffer.from(cookie[2], "hex"))) {
    return { nonce: cookie[1], established: true };
  }

  const nonce = randomBytes(32).toString("hex");
  jar.set(name, `${nonce}.${sign(nonce).toString("hex")}`, {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 365 * 24 * 60 * 60,
  });
  return { nonce, established: false };
}

type ScratchStatus = {
  status: string;
  open_token?: string;
  redeem_token?: string;
  card_number?: string;
  image_path?: string | null;
  prize?: {
    kind: "voucher" | "percentage_discount" | "free_item";
    name: string;
    value_fils: number | null;
    discount_basis_points: number | null;
    image_path: string | null;
  };
};

async function scratchRpc(
  name: "scr03_issue" | "scr05_issue" | "scr05b_issue_previous" | "scr05b_issue_previous_date" | "scr05_customer" | "scr05_redeem" | "scr06_redeem_card_number",
  args: Record<string, unknown>,
) {
  const { data, error } = await serviceClient().rpc(name, args).single<ScratchStatus>();
  if (error?.code === "42501") problem(403, "permission_denied");
  if (error?.code === "22023") problem(400, "invalid_input");
  if ((name === "scr05b_issue_previous" || name === "scr05b_issue_previous_date") && (error?.code === "PGRST202" || error?.code === "42883")) {
    problem(503, "previous_feature_unavailable");
  }
  if (error || !data || typeof data.status !== "string") problem(503, "scratch_unavailable");
  return data;
}

export async function issueCard(input: unknown, origin: URL) {
  const { access } = await requireAccount();
  if (!access.can_issue) problem(403, "permission_denied");

  const explicitCampaign = !!input && typeof input === "object" && "campaignId" in input;
  const { receiptNumber, netAmountFils, recoverOnly } = workplaceIssueInput(input);
  const campaignId = explicitCampaign ? issueInput(input).campaignId : null;
  if (campaignId && recoverOnly) problem(400, "invalid_input");
  const { nonce, established } = await browserIdentity();
  // Establish the cookie before writing so a lost first response can never strand an issued card.
  if (!established) problem(428, "browser_required");

  const args = { ...actorArgs(access), p_receipt: receiptNumber, p_amount_fils: netAmountFils, p_browser: nonce };
  const result = campaignId
    ? await scratchRpc("scr03_issue", { ...args, p_campaign: campaignId })
    : await scratchRpc("scr05_issue", { ...args, p_recover_only: recoverOnly });
  return issueResponse(result, origin);
}

export async function issuePreviousCard(input: unknown, origin: URL) {
  const { access } = await requireAccount();
  if (!access.can_issue) problem(403, "permission_denied");
  const invoice = previousIssueInput(input);
  const { nonce, established } = await browserIdentity();
  if (!established) problem(428, "browser_required");
  const args = { ...actorArgs(access), p_receipt: invoice.receiptNumber, p_amount_fils: invoice.netAmountFils, p_browser: nonce };
  const result = "purchaseDate" in invoice
    ? await scratchRpc("scr05b_issue_previous_date", { ...args, p_purchase_date: invoice.purchaseDate })
    : await scratchRpc("scr05b_issue_previous", { ...args, p_purchase_local: invoice.purchaseLocal });
  return issueResponse(result, origin);
}

async function issueResponse({ open_token, ...result }: ScratchStatus, origin: URL) {
  if (result.status !== "issued") return result;
  if (!open_token || !scratchTokenPattern.test(open_token)) problem(503, "scratch_unavailable");
  const openUrl = new URL("/scratch", origin);
  openUrl.hash = new URLSearchParams({ open: open_token }).toString();
  return { ...result, open_url: openUrl.href, qr_data_url: await QRCode.toDataURL(openUrl.href, { errorCorrectionLevel: "M" }) };
}

export async function customerCard(input: unknown) {
  const { token, progressBasisPoints } = customerInput(input);
  if (await hasSignedInUser()) problem(403, "staff_session");
  const { nonce } = await browserIdentity();
  const { redeem_token, prize, ...result } = await scratchRpc("scr05_customer", {
    p_token: token, p_browser: nonce, p_signed_in: false, p_progress: progressBasisPoints,
  });
  if (result.status === "issuer_browser" || result.status === "staff_session") problem(403, result.status);
  if (result.status === "rate_limited") problem(429, result.status);
  if (result.status === "not_found") problem(404, result.status);
  if (result.status !== "revealed") return result;
  if (!prize || !redeem_token || !scratchTokenPattern.test(redeem_token)) problem(503, "scratch_unavailable");

  const { image_path, ...visiblePrize } = prize;
  return {
    ...result, prize: { ...visiblePrize, image_url: await prizeImage(image_path) },
    redeem_token, qr_data_url: await QRCode.toDataURL(redeem_token, { errorCorrectionLevel: "M" }),
  };
}

async function prizeImage(image_path: string | null | undefined) {
  const safeImagePath = image_path?.split("/").every((segment) =>
    segment && segment !== "." && segment !== ".." && !/[\\%?#\p{Cc}]/u.test(segment));
  const image = image_path && safeImagePath
    ? await serviceClient().storage.from("prize-images").createSignedUrl(image_path, 60)
    : null;
  return image?.data?.signedUrl ?? null;
}

export async function redeemCard(input: unknown) {
  const { access } = await requireAccount();
  if (!access.can_redeem) problem(403, "permission_denied");
  const { token, cardNumber, confirm, receiptNumber, eligibleAmountFils, purchaseNetFils } = redeemInput(input);
  const { image_path, ...result } = await scratchRpc(cardNumber ? "scr06_redeem_card_number" : "scr05_redeem", {
    ...actorArgs(access), ...(cardNumber ? { p_card_number: cardNumber } : { p_token: token }),
    p_confirm: confirm, p_receipt: receiptNumber,
    p_eligible_fils: eligibleAmountFils, p_purchase_fils: purchaseNetFils,
  });
  return result.status === "redeemable" ? { ...result, image_url: await prizeImage(image_path) } : result;
}

export async function scratchMutation(request: Request, operation: (input: unknown, origin: URL) => Promise<unknown>) {
  const response = await mutation(request, async (origin) => operation(await jsonBody(request), origin));
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  if (response.status === 429) response.headers.set("Retry-After", "60");
  return response;
}

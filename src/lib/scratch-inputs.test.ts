import { describe, expect, it } from "vitest";
import { HttpProblem } from "./auth/http";
import { customerInput, issueInput, redeemInput } from "./scratch-inputs";

const campaignId = "03000000-0000-0000-0000-000000000010";
const token = "a".repeat(64);

describe("scratch request validation", () => {
  it("accepts invoice amounts in whole fils only", () => {
    expect(issueInput({ campaignId, receiptNumber: " POS-5 ", netAmountFils: 4999 })).toEqual({
      campaignId, receiptNumber: "POS-5", netAmountFils: 4999,
    });
    for (const netAmountFils of [5.001, "5000", -1, 2147483648]) {
      expect(() => issueInput({ campaignId, receiptNumber: "POS-5", netAmountFils })).toThrow(HttpProblem);
    }
  });

  it("accepts scratch progress as basis points and supports inspecting without revealing", () => {
    expect(customerInput({ token })).toEqual({ token, progressBasisPoints: null });
    expect(customerInput({ token, progressBasisPoints: 6000 }).progressBasisPoints).toBe(6000);
    expect(() => customerInput({ token, progressBasisPoints: 10001 })).toThrow(HttpProblem);
    expect(() => customerInput({ token: "short", progressBasisPoints: 6000 })).toThrow(HttpProblem);
  });

  it("requires a receipt only when confirming a redemption", () => {
    expect(redeemInput({ token, action: "quote" }).receiptNumber).toBeNull();
    expect(() => redeemInput({ token, action: "confirm" })).toThrow("receipt_required");
    expect(() => redeemInput({ token, action: "confirm", receiptNumber: " " })).toThrow(HttpProblem);
    expect(redeemInput({ token, action: "confirm", receiptNumber: "delivery" }).purchaseNetFils).toBeNull();
  });

  it("defaults purchase net to eligible net and leaves a no-purchase redemption intact", () => {
    expect(redeemInput({ token, action: "confirm", receiptNumber: "NEW", eligibleAmountFils: 5 }))
      .toEqual({ token, confirm: true, receiptNumber: "NEW", eligibleAmountFils: 5, purchaseNetFils: 5 });
    expect(redeemInput({ token, action: "quote" }))
      .toEqual({ token, confirm: false, receiptNumber: null, eligibleAmountFils: null, purchaseNetFils: null });
    expect(() => redeemInput({ token, action: "confirm", eligibleAmountFils: 5, purchaseNetFils: 4 }))
      .toThrow(HttpProblem);
  });
});

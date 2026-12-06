import { describe, expect, it } from "vitest";
import { HttpProblem } from "./auth/http";
import { customerInput, issueInput, previousIssueInput, redeemInput } from "./scratch-inputs";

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

  it("requires POS confirmation and a valid Amman wall-clock receipt time", () => {
    const input = { receiptNumber: " PREV-10 ", netAmountFils: 5001, purchaseLocal: "2026-12-04T17:13:02", verifiedReceipt: true };
    expect(previousIssueInput(input)).toEqual({
      receiptNumber: "PREV-10", netAmountFils: 5001, purchaseLocal: input.purchaseLocal,
    });
    expect(() => previousIssueInput({ ...input, verifiedReceipt: false })).toThrow("receipt_verification_required");
    for (const purchaseLocal of ["", "2026-02-30T04:09", "2026-12-04T24:00", "2026-12-04T17:13Z", "2026-12-04T17:13+03:00"]) {
      expect(() => previousIssueInput({ ...input, purchaseLocal })).toThrow("invalid_purchase_time");
    }
  });

  it("validates an actual receipt date and keeps it separate from a timestamp", () => {
    const input = { receiptNumber: " POS-DATE ", netAmountFils: 5001, verifiedReceipt: true };
    expect(previousIssueInput({ ...input, purchaseDate: "2028-02-29" })).toEqual({
      receiptNumber: "POS-DATE", netAmountFils: 5001, purchaseDate: "2028-02-29",
    });
    for (const purchaseDate of ["2026-02-29", "2026-11-31", "2026-12-04T00:00", ""]) {
      expect(() => previousIssueInput({ ...input, purchaseDate })).toThrow("invalid_purchase_date");
    }
    expect(() => previousIssueInput({ ...input, purchaseDate: "2026-12-04", purchaseLocal: "2026-12-04T00:00" }))
      .toThrow("invalid_purchase_date");
  });

  it("accepts scratch progress as basis points and supports inspecting without revealing", () => {
    expect(customerInput({ token })).toEqual({ token, progressBasisPoints: null });
    expect(customerInput({ token, progressBasisPoints: 6000 }).progressBasisPoints).toBe(6000);
    expect(() => customerInput({ token, progressBasisPoints: 10001 })).toThrow(HttpProblem);
    expect(() => customerInput({ token: "short", progressBasisPoints: 6000 })).toThrow(HttpProblem);
  });

  it("normalizes short card numbers only for staff redemption", () => {
    expect(redeemInput({ cardNumber: "  a1b2c3d4 ", action: "quote" }).cardNumber).toBe("A1B2C3D4");
    for (const cardNumber of ["A1B2 C3D4", "A1B2C3D", "G1B2C3D4", token]) {
      expect(() => redeemInput({ cardNumber, action: "quote" })).toThrow("invalid_input");
    }
    expect(() => redeemInput({ cardNumber: "A1B2C3D4", token, action: "quote" })).toThrow("invalid_input");
    expect(() => customerInput({ token: "a1b2c3d4" })).toThrow("invalid_input");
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

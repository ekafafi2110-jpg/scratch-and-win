import { describe, expect, it } from "vitest";
import { amountFils, couponNumber, couponToken, issueLinkToken } from "./scratch-presentation";

const token = "0123456789abcdef".repeat(4);

describe("scratch interface inputs", () => {
  it("accepts the exact issuance fragment without accepting extra parameters or a redemption code", () => {
    expect(issueLinkToken(`#open=${token}`)).toBe(token);
    expect(issueLinkToken(`#open=${token}&next=other`)).toBeNull();
    expect(issueLinkToken(token)).toBeNull();
  });

  it("converts the displayed coupon number back to the engine token", () => {
    const displayed = couponNumber(token);
    expect(couponToken(displayed)).toBe(token);
    expect(couponToken(displayed.replaceAll("-", "\n"))).toBe(token);
    expect(couponToken(token)).toBe(token);
    expect(couponToken(`#open=${token}`)).toBeNull();
    expect(couponToken("GLD-20571")).toBeNull();
  });

  it("accepts Arabic and Latin decimal inputs as integer fils", () => {
    expect(amountFils("٥٫٠٠١")).toBe(5001);
    expect(amountFils("10.25")).toBe(10250);
    expect(amountFils("0")).toBe(0);
    for (const input of ["", "1.0001", "-1", "1e3", "2147483.648", "3,0"]) {
      expect(amountFils(input)).toBeNull();
    }
  });
});

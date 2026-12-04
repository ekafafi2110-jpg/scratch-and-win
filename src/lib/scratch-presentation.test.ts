import { describe, expect, it } from "vitest";
import { amountFils, couponNumber, couponToken, issueLinkToken, prizeValue, redemptionAmounts, whatsappCardLink } from "./scratch-presentation";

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

  it.each(["store.example", "scratch-git-feature-team.vercel.app", "scratch-abc123-team.vercel.app"])(
    "opens a WhatsApp draft with the exact card link on %s", (host) => {
      const card = `https://${host}/scratch#open=${token}`;
      for (const input of ["790000001", "0790000001", "+962 79-000-0001", "00962 790000001", "٠٧٩٠٠٠٠٠٠١"]) {
        const link = new URL(whatsappCardLink(input, card)!);
        expect(link.origin).toBe("https://wa.me");
        expect(link.pathname).toBe("/962790000001");
        expect(link.searchParams.get("text")?.split("\n").at(-1)).toBe(card);
        expect(link.hash).toBe("");
      }
    },
  );

  it("rejects invalid, non-mobile and foreign numbers", () => {
    for (const input of ["", "079000001", "07900000011", "06 5000000", "+966790000001", "0790000001 ext 2", "797000001/"]) {
      expect(whatsappCardLink(input, "https://store.example/scratch")).toBeNull();
    }
  });
});


describe("displayed prize values", () => {
  const prize = { name: "Test prize", value_fils: null, discount_basis_points: null, image_url: null };

  it.each([[1000, "10%"], [1255, "12.55%"], [50, "0.5%"]])(
    "formats %i basis points as %s", (basisPoints, label) => {
      expect(prizeValue({ ...prize, kind: "percentage_discount", discount_basis_points: basisPoints }))
        .toBe(`خصم ${label}`);
    },
  );

  it("keeps fixed-value and free-item labels unchanged", () => {
    expect(prizeValue({ ...prize, kind: "voucher", value_fils: 4500 })).toBe("قسيمة بقيمة 4.500 د.أ");
    expect(prizeValue({ ...prize, kind: "free_item" })).toBe("صنف مجاني");
  });
});


describe("a single pre-coupon redemption invoice amount", () => {
  it("uses the whole invoice once as the discount base and purchase total", () => {
    expect(redemptionAmounts("٦٫٠٠٠")).toEqual({ eligibleAmountFils: 6000, purchaseNetFils: 6000 });
    expect(redemptionAmounts("6.123")).toEqual({ eligibleAmountFils: 6123, purchaseNetFils: 6123 });
    expect(redemptionAmounts("0")).toEqual({ eligibleAmountFils: 0, purchaseNetFils: 0 });
  });

  it.each(["", "-1", "6.0001"])("does not send an invalid amount %s", (amount) => {
    expect(redemptionAmounts(amount)).toBeNull();
  });
});

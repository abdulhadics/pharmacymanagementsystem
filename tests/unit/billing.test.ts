import { describe, expect, it } from "vitest";
import { BillError, calculateBill, refundAmount, settlePayment } from "@/lib/domain/billing";
import { allocateProportionally, formatPKR, parseRupees } from "@/lib/domain/money";

const limits = { maxItemDiscountPct: 10, maxBillDiscountPct: 10 };

describe("money", () => {
  it("parses rupees into whole paisa without float errors", () => {
    expect(parseRupees("12.5")).toBe(1250);
    expect(parseRupees("1,250.75")).toBe(125075);
    expect(parseRupees("0.1")).toBe(10);
    expect(() => parseRupees("12.345")).toThrow();
    expect(formatPKR(125075)).toBe("Rs 1,250.75");
  });

  it("splits a discount so the parts add up exactly", () => {
    const parts = allocateProportionally(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });
});

describe("bill totals and discounts (FR-POS-03)", () => {
  it("applies item and bill discounts, amount or percent", () => {
    const bill = calculateBill(
      [
        { unitPricePaisa: 3500, quantity: 2, discount: { type: "PERCENT", value: 10 } }, // 7000 - 700
        { unitPricePaisa: 1000, quantity: 3, discount: { type: "AMOUNT", value: 100 } }, // 3000 - 100
      ],
      { type: "AMOUNT", value: 500 },
      limits,
    );
    expect(bill.subtotalPaisa).toBe(10000);
    expect(bill.itemDiscountPaisa).toBe(800);
    expect(bill.billDiscountPaisa).toBe(500);
    expect(bill.totalPaisa).toBe(8700);
    expect(bill.lines.reduce((s, l) => s + l.netPaisa, 0)).toBe(8700);
  });

  it("refuses discounts above Admin's limits, except for Admin", () => {
    const lines = [{ unitPricePaisa: 1000, quantity: 1, discount: { type: "PERCENT" as const, value: 20 } }];
    expect(() => calculateBill(lines, null, limits)).toThrow(BillError);
    expect(calculateBill(lines, null, { ...limits, bypass: true }).totalPaisa).toBe(800);
    expect(() => calculateBill([{ unitPricePaisa: 1000, quantity: 1 }], { type: "PERCENT", value: 15 }, limits)).toThrow(/Bill discount/);
  });
});

describe("payment split (FR-POS-04, FR-CUS-06)", () => {
  it("works out change on cash", () => {
    expect(settlePayment(8700, { cardPaisa: 0, creditPaisa: 0, tenderedPaisa: 10000 })).toMatchObject({ cashPaisa: 8700, changePaisa: 1300 });
  });
  it("puts the unpaid part on udhaar", () => {
    expect(settlePayment(10000, { cardPaisa: 0, creditPaisa: 6000, tenderedPaisa: 4000 })).toMatchObject({ cashPaisa: 4000, creditPaisa: 6000, changePaisa: 0 });
  });
  it("rejects too little cash", () => {
    expect(() => settlePayment(10000, { cardPaisa: 0, creditPaisa: 0, tenderedPaisa: 5000 })).toThrow(/less than/);
  });
});

describe("refund on return (FR-POS-08, FR-LSE-07)", () => {
  it("refunds the price actually paid, and a full return refunds the whole line", () => {
    // 10 tablets sold for Rs 33.33 in total
    const parts = [refundAmount(3333, 10, 0, 3), refundAmount(3333, 10, 3, 3), refundAmount(3333, 10, 6, 4)];
    expect(parts.reduce((a, b) => a + b)).toBe(3333);
    expect(() => refundAmount(3333, 10, 8, 3)).toThrow(/more than was sold/);
  });
});

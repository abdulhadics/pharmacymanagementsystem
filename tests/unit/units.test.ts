import { describe, expect, it } from "vitest";
import { describeQuantity, roundLoosePrice, sellableUnits, toBaseQuantity, unitPrice, validateUnits, type UnitDef } from "@/lib/domain/units";

const panadol: UnitDef[] = [
  { name: "Tablet", factor: 1, salePricePaisa: null },
  { name: "Strip", factor: 10, salePricePaisa: 3500 },
  { name: "Box", factor: 200, salePricePaisa: 70000 },
];

describe("pack sizes and loose units", () => {
  it("converts any unit to smallest units (FR-LSE-03)", () => {
    expect(toBaseQuantity(2, 200)).toBe(400);
    expect(toBaseQuantity(3, 10)).toBe(30);
    expect(toBaseQuantity(4, 1)).toBe(4);
    expect(() => toBaseQuantity(0, 10)).toThrow();
    expect(() => toBaseQuantity(1.5, 10)).toThrow();
  });

  it("shows stock as packs and loose units together (FR-LSE-02)", () => {
    const units = [
      { name: "Tablet", factor: 1 },
      { name: "Strip", factor: 10 },
      { name: "Box", factor: 100 },
    ];
    expect(describeQuantity(234, units)).toBe("2 Box, 3 Strip, 4 Tablet");
    expect(describeQuantity(200, units)).toBe("2 Box");
    expect(describeQuantity(7, units)).toBe("7 Tablet");
    expect(describeQuantity(0, units)).toBe("0");
  });

  it("derives the loose price from the strip price and rounds it (FR-LSE-04)", () => {
    expect(unitPrice(panadol, panadol[0], "NONE")).toBe(350);
    const odd: UnitDef[] = [
      { name: "Tablet", factor: 1, salePricePaisa: null },
      { name: "Strip", factor: 6, salePricePaisa: 2000 }, // Rs 20 / 6 = Rs 3.33
    ];
    expect(unitPrice(odd, odd[0], "NONE")).toBe(333);
    expect(unitPrice(odd, odd[0], "NEAREST_RUPEE")).toBe(300);
    expect(unitPrice(odd, odd[0], "UP_RUPEE")).toBe(400);
    expect(unitPrice(odd, odd[0], "NEAREST_HALF")).toBe(350);
  });

  it("uses Admin's own loose price when set (FR-LSE-04)", () => {
    const custom = [{ ...panadol[0], salePricePaisa: 400 }, panadol[1], panadol[2]];
    expect(unitPrice(custom, custom[0], "NEAREST_RUPEE")).toBe(400);
  });

  it("never rounds a loose price down to zero", () => {
    expect(roundLoosePrice(20, "NEAREST_RUPEE")).toBe(100);
  });

  it("hides the loose unit when a medicine is not for loose sale (FR-LSE-05)", () => {
    expect(sellableUnits(panadol, false).map((u) => u.name)).toEqual(["Strip", "Box"]);
    expect(sellableUnits(panadol, true).map((u) => u.name)).toEqual(["Tablet", "Strip", "Box"]);
    const syrup = [{ name: "Bottle", factor: 1 }];
    expect(sellableUnits(syrup, false)).toHaveLength(1);
  });

  it("rejects broken pack definitions", () => {
    expect(validateUnits(panadol)).toEqual([]);
    expect(validateUnits([{ name: "Strip", factor: 10, salePricePaisa: 100 }])).toContain("The smallest unit must have a factor of 1");
    expect(validateUnits([...panadol, { name: "Carton", factor: 250, salePricePaisa: 1 }]).join()).toMatch(/not a whole number/);
    expect(validateUnits([{ name: "Bottle", factor: 1, salePricePaisa: null }]).join()).toMatch(/price is required/);
  });
});

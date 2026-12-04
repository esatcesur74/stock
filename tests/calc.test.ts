import { describe, expect, it } from "vitest";
import { calculateLandedCost } from "@/modules/purchasing/landed-cost";
import { weightedAverage, effectiveUnitCost } from "@/modules/inventory/costing";
import { calcSale } from "@/modules/sales/calc";
import { isMvaApplicable, mvaTermin } from "@/modules/mva/mva";

describe("landed cost", () => {
  const order = { usdNokRate: 10, shippingNok: 1000, customsNok: 500, otherCostsNok: 0, allocation: "BY_WEIGHT" as const };

  it("kg'a göre dağıtır (genser ağır, şapka hafif)", () => {
    const r = calculateLandedCost(order, [
      { id: "genser", quantity: 10, unitPriceUsd: 20, unitWeightKg: 0.8 }, // 8 kg
      { id: "sapka", quantity: 10, unitPriceUsd: 5, unitWeightKg: 0.2 }, // 2 kg
    ]);
    // ek masraf 1500: genser 1200, şapka 300
    expect(r.items[0].allocatedNok.toNumber()).toBe(1200);
    expect(r.items[0].landedUnitCostNok.toNumber()).toBe(320); // (2000+1200)/10
    expect(r.items[1].landedUnitCostNok.toNumber()).toBe(80); // (500+300)/10
    expect(r.landedTotalNok.toNumber()).toBe(4000);
  });

  it("ağırlık yoksa değere göre dağıtır", () => {
    const r = calculateLandedCost(order, [
      { id: "a", quantity: 10, unitPriceUsd: 20 },
      { id: "b", quantity: 10, unitPriceUsd: 5 },
    ]);
    expect(r.effectiveAllocation).toBe("BY_VALUE");
    expect(r.items[0].allocatedNok.toNumber()).toBe(1200);
  });

  it("elle girilen değeri ezmez", () => {
    const r = calculateLandedCost(order, [
      { id: "a", quantity: 10, unitPriceUsd: 20, landedOverridden: true, landedUnitCostNok: 999 },
    ]);
    expect(r.items[0].landedUnitCostNok.toNumber()).toBe(999);
  });
});

describe("maliyet", () => {
  it("ağırlıklı ortalama", () => {
    expect(weightedAverage(10, 100, 10, 200).toNumber()).toBe(150);
    expect(weightedAverage(0, 0, 5, 80).toNumber()).toBe(80);
  });
  it("gerçek maliyet yoksa tahmini kullanır", () => {
    expect(effectiveUnitCost({ avgCostNok: 0, productEstimatedUnitCostNok: 250 })).toMatchObject({ source: "ESTIMATE" });
    expect(effectiveUnitCost({ avgCostNok: 300, estimatedUnitCostNok: 250 }).cost.toNumber()).toBe(300);
  });
});

describe("satış", () => {
  it("MVA hariç gelir üzerinden kâr", () => {
    const r = calcSale(
      { mvaApplicable: true, shippingChargedNok: 125, shippingPaidNok: 90, paymentFeeNok: 30 },
      [{ quantity: 2, listPriceNok: 1000, discountNok: 250, unitCostNok: 300 }],
    );
    // brüt ürün 1750 → net 1400; kargo 125 → 100; net gelir 1500
    expect(r.grossTotalNok.toNumber()).toBe(1875);
    expect(r.netRevenueNok.toNumber()).toBe(1500);
    expect(r.mvaNok.toNumber()).toBe(375);
    expect(r.items[0].discountPct.toNumber()).toBe(12.5);
    // 1500 − 600 − 30 − 90 = 780
    expect(r.profitNok.toNumber()).toBe(780);
    expect(r.marginPct.toNumber()).toBe(52);
    expect(r.shippingDiffNok.toNumber()).toBe(10);
  });

  it("yüzde indirim ve iade", () => {
    const r = calcSale(
      { mvaApplicable: true, shippingChargedNok: 0, shippingPaidNok: 0, paymentFeeNok: 0 },
      [{ quantity: 3, refundedQty: 1, listPriceNok: 500, discountPct: 10, unitCostNok: 100, overrides: { discountPct: true } }],
    );
    expect(r.items[0].discountNok.toNumber()).toBe(100);
    expect(r.items[0].grossNok.toNumber()).toBe(900);
  });
});

describe("MVA", () => {
  it("kayıt tarihine göre", () => {
    const reg = new Date(Date.UTC(2026, 6, 1));
    expect(isMvaApplicable(new Date("2026-06-30T12:00:00Z"), reg)).toBe(false);
    expect(isMvaApplicable(new Date("2026-07-01T08:00:00Z"), reg)).toBe(true);
  });
  it("termin", () => {
    expect(mvaTermin(new Date("2026-12-02"))).toEqual({ year: 2026, termin: 6 });
  });
});

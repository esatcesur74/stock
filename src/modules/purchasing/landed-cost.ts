import { Decimal, d, r2, type Num } from "@/lib/money";

export type Allocation = "BY_WEIGHT" | "BY_VALUE" | "BY_QTY";

export interface LandedOrderInput {
  usdNokRate: Num;
  shippingNok: Num;
  customsNok: Num;
  otherCostsNok: Num;
  allocation: Allocation;
  // importMvaNok bilerek yok: indirilebilir MVA, maliyete girmez.
}

export interface LandedItemInput {
  id: string;
  quantity: number;
  unitPriceUsd: Num;
  unitWeightKg?: Num;
  landedOverridden?: boolean;
  landedUnitCostNok?: Num;
}

export interface LandedItemResult {
  id: string;
  goodsNok: Decimal; // satır mal bedeli (NOK)
  allocatedNok: Decimal; // satıra düşen ek masraf
  landedUnitCostNok: Decimal;
  overridden: boolean;
}

export interface LandedResult {
  items: LandedItemResult[];
  /** Ağırlık seçildi ama ağırlık girilmemişse değere göre dağıtılır. */
  effectiveAllocation: Allocation;
  goodsTotalNok: Decimal;
  extraTotalNok: Decimal;
  landedTotalNok: Decimal;
}

/**
 * Birim başı landed cost:
 *   (adet × birim USD × kur + satıra düşen shipment/gümrük/diğer) / adet
 * Dağıtım: kg (adet × birim ağırlık), USD değer veya adet oranında.
 */
export function calculateLandedCost(order: LandedOrderInput, items: LandedItemInput[]): LandedResult {
  const rate = d(order.usdNokRate);
  const extra = d(order.shippingNok).plus(d(order.customsNok)).plus(d(order.otherCostsNok));

  const valid = items.filter((i) => i.quantity > 0);
  const goods = new Map(valid.map((i) => [i.id, d(i.unitPriceUsd).times(i.quantity).times(rate)]));

  let allocation = order.allocation;
  const basisOf = (i: LandedItemInput, a: Allocation): Decimal => {
    if (a === "BY_WEIGHT") return d(i.unitWeightKg).times(i.quantity);
    if (a === "BY_QTY") return new Decimal(i.quantity);
    return goods.get(i.id) ?? new Decimal(0);
  };

  let totalBasis = valid.reduce((s, i) => s.plus(basisOf(i, allocation)), new Decimal(0));
  if (totalBasis.isZero() && allocation !== "BY_VALUE") {
    allocation = "BY_VALUE";
    totalBasis = valid.reduce((s, i) => s.plus(basisOf(i, allocation)), new Decimal(0));
  }
  if (totalBasis.isZero() && allocation === "BY_VALUE") {
    allocation = "BY_QTY";
    totalBasis = valid.reduce((s, i) => s.plus(basisOf(i, allocation)), new Decimal(0));
  }

  const results: LandedItemResult[] = items.map((i) => {
    const g = goods.get(i.id) ?? new Decimal(0);
    const allocated =
      i.quantity > 0 && !totalBasis.isZero() ? extra.times(basisOf(i, allocation)).div(totalBasis) : new Decimal(0);
    const computed = i.quantity > 0 ? r2(g.plus(allocated).div(i.quantity)) : new Decimal(0);
    const overridden = Boolean(i.landedOverridden);
    return {
      id: i.id,
      goodsNok: r2(g),
      allocatedNok: r2(allocated),
      landedUnitCostNok: overridden ? r2(i.landedUnitCostNok) : computed,
      overridden,
    };
  });

  const goodsTotal = [...goods.values()].reduce((s, v) => s.plus(v), new Decimal(0));
  const landedTotal = results.reduce(
    (s, r) => s.plus(r.landedUnitCostNok.times(items.find((i) => i.id === r.id)!.quantity)),
    new Decimal(0),
  );

  return {
    items: results,
    effectiveAllocation: allocation,
    goodsTotalNok: r2(goodsTotal),
    extraTotalNok: r2(extra),
    landedTotalNok: r2(landedTotal),
  };
}

import { Decimal, d, r2, type Num } from "@/lib/money";

/**
 * Ağırlıklı ortalama maliyet. Her varyant tek bir ürüne, ürün tek bir drop'a bağlı
 * olduğu için ortalama fiilen drop bazında oluşur (drop'lar birbirinin maliyetini etkilemez).
 */
export function weightedAverage(oldQty: number, oldAvg: Num, inQty: number, inUnitCost: Num): Decimal {
  if (inQty <= 0) return r2(oldAvg);
  if (oldQty <= 0) return r2(inUnitCost);
  const total = d(oldAvg).times(oldQty).plus(d(inUnitCost).times(inQty));
  return r2(total.div(oldQty + inQty));
}

/**
 * Satışta kullanılacak birim maliyet: gerçek ortalama maliyet varsa o,
 * yoksa elle girilen tahmini maliyet (varyant, yoksa ürün).
 */
export function effectiveUnitCost(v: {
  avgCostNok: Num;
  estimatedUnitCostNok?: Num;
  productEstimatedUnitCostNok?: Num;
}): { cost: Decimal; source: "ACTUAL" | "ESTIMATE" | "NONE" } {
  const avg = d(v.avgCostNok);
  if (avg.gt(0)) return { cost: r2(avg), source: "ACTUAL" };
  const est = v.estimatedUnitCostNok ?? v.productEstimatedUnitCostNok;
  if (est !== null && est !== undefined && d(est).gt(0)) return { cost: r2(est), source: "ESTIMATE" };
  return { cost: new Decimal(0), source: "NONE" };
}

export function estimatedCost(v: { estimatedUnitCostNok?: Num; productEstimatedUnitCostNok?: Num }): Decimal | null {
  const est = v.estimatedUnitCostNok ?? v.productEstimatedUnitCostNok;
  return est === null || est === undefined ? null : r2(est);
}

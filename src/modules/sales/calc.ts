import { Decimal, d, r2, type Num } from "@/lib/money";
import { exMva } from "@/modules/mva/mva";

export type Overrides = Record<string, boolean>;

export interface SaleItemInput {
  quantity: number;
  refundedQty?: number;
  listPriceNok: Num; // birim, MVA dahil
  discountNok?: Num; // satır toplamı, MVA dahil
  discountPct?: Num;
  unitCostNok: Num;
  overrides?: Overrides;
  // overrides'ta işaretli alanlar için mevcut değerler
  grossNok?: Num;
  netNok?: Num;
  profitNok?: Num;
}

export interface SaleItemResult {
  discountNok: Decimal;
  discountPct: Decimal;
  grossNok: Decimal;
  netNok: Decimal;
  costNok: Decimal;
  profitNok: Decimal;
}

export interface SaleInput {
  mvaApplicable: boolean;
  mvaRatePct?: Num;
  shippingChargedNok: Num; // müşteriden alınan, MVA dahil
  shippingPaidNok: Num; // Profrakt'a ödenen (MVA hariç)
  paymentFeeNok: Num; // ödeme ücreti (MVA'dan muaf)
  overrides?: Overrides;
  current?: Partial<Record<"grossTotalNok" | "netRevenueNok" | "mvaNok" | "costTotalNok" | "profitNok" | "marginPct", Num>>;
}

export function calcItem(i: SaleItemInput, mvaApplicable: boolean, mvaRatePct: Num = 25): SaleItemResult {
  const o = i.overrides ?? {};
  const qty = Math.max(0, i.quantity - (i.refundedQty ?? 0));
  const list = d(i.listPriceNok).times(qty);

  let discountNok: Decimal;
  let discountPct: Decimal;
  if (o.discountPct && !o.discountNok) {
    discountPct = d(i.discountPct);
    discountNok = r2(list.times(discountPct).div(100));
  } else {
    discountNok = r2(i.discountNok);
    discountPct = list.isZero() ? new Decimal(0) : r2(discountNok.div(list).times(100));
  }

  const grossNok = o.grossNok ? r2(i.grossNok) : r2(list.minus(discountNok));
  const netNok = o.netNok ? r2(i.netNok) : exMva(grossNok, mvaApplicable, mvaRatePct);
  const costNok = r2(d(i.unitCostNok).times(qty));
  const profitNok = o.profitNok ? r2(i.profitNok) : r2(netNok.minus(costNok));
  return { discountNok, discountPct, grossNok, netNok, costNok, profitNok };
}

export interface SaleResult {
  items: SaleItemResult[];
  grossTotalNok: Decimal;
  netRevenueNok: Decimal;
  mvaNok: Decimal;
  costTotalNok: Decimal;
  profitNok: Decimal;
  marginPct: Decimal;
  shippingDiffNok: Decimal; // müşteriden alınan (MVA hariç) − ödenen
}

/**
 * Kâr = MVA hariç net gelir (ürünler + müşteriden alınan kargo)
 *       − maliyet − ödeme ücreti − ödenen kargo.
 * Marj = kâr / net gelir.
 */
export function calcSale(sale: SaleInput, items: SaleItemInput[]): SaleResult {
  const rate = sale.mvaRatePct ?? 25;
  const o = sale.overrides ?? {};
  const cur = sale.current ?? {};
  const res = items.map((i) => calcItem(i, sale.mvaApplicable, rate));

  const sum = (f: (r: SaleItemResult) => Decimal) => res.reduce((s, r) => s.plus(f(r)), new Decimal(0));
  const shipNet = exMva(sale.shippingChargedNok, sale.mvaApplicable, rate);

  const grossTotalNok = o.grossTotalNok ? r2(cur.grossTotalNok) : r2(sum((r) => r.grossNok).plus(d(sale.shippingChargedNok)));
  const netRevenueNok = o.netRevenueNok ? r2(cur.netRevenueNok) : r2(sum((r) => r.netNok).plus(shipNet));
  const mvaNok = o.mvaNok ? r2(cur.mvaNok) : r2(grossTotalNok.minus(netRevenueNok));
  const costTotalNok = o.costTotalNok ? r2(cur.costTotalNok) : r2(sum((r) => r.costNok));
  const profitNok = o.profitNok
    ? r2(cur.profitNok)
    : r2(netRevenueNok.minus(costTotalNok).minus(d(sale.paymentFeeNok)).minus(d(sale.shippingPaidNok)));
  const marginPct = o.marginPct
    ? r2(cur.marginPct)
    : netRevenueNok.isZero()
      ? new Decimal(0)
      : r2(profitNok.div(netRevenueNok).times(100));

  return {
    items: res,
    grossTotalNok,
    netRevenueNok,
    mvaNok,
    costTotalNok,
    profitNok,
    marginPct,
    shippingDiffNok: r2(shipNet.minus(d(sale.shippingPaidNok))),
  };
}

/** Ödeme ücreti tahmini: yüzde + sabit. */
export function estimatePaymentFee(grossTotal: Num, pct: Num, fixed: Num): Decimal {
  return r2(d(grossTotal).times(d(pct)).div(100).plus(d(fixed)));
}

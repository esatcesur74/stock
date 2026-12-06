import "server-only";
import { db } from "@/lib/db";
import { Decimal, d, r2 } from "@/lib/money";
import { effectiveUnitCost, estimatedCost } from "@/modules/inventory/costing";
import { exMva } from "@/modules/mva/mva";

export interface Totals {
  revenue: Decimal; // MVA hariç net gelir
  cost: Decimal;
  fees: Decimal;
  shippingPaid: Decimal;
  shippingCharged: Decimal; // MVA hariç
  profit: Decimal;
  units: number;
  orders: number;
}

const zero = (): Totals => ({ revenue: d(0), cost: d(0), fees: d(0), shippingPaid: d(0), shippingCharged: d(0), profit: d(0), units: 0, orders: 0 });

export function margin(t: Totals) {
  return t.revenue.isZero() ? d(0) : r2(t.profit.div(t.revenue).times(100));
}

function osloParts(date: Date) {
  const s = date.toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" }); // YYYY-MM-DD
  return { year: Number(s.slice(0, 4)), month: s.slice(0, 7) };
}

/**
 * Satışları yükleyip drop / ay / yıl bazında toplar.
 * Satış seviyesindeki kalemler (ödeme ücreti, kargo) drop'lara satırların net gelir payına göre dağıtılır.
 */
export async function salesAnalytics(companyId: string, opts: { year?: number; dropId?: string }) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  const sales = await db.sale.findMany({
    where: { companyId, status: { not: "CANCELLED" } },
    include: { items: { include: { variant: { include: { product: { include: { drop: true } } } } } } },
    orderBy: { soldAt: "asc" },
  });

  const byDrop = new Map<string, Totals & { name: string }>();
  const byMonth = new Map<string, Totals>();
  const byYear = new Map<number, Totals>();
  const sellers = new Map<string, { sku: string; name: string; units: number; revenue: Decimal; profit: Decimal }>();
  const products = new Map<string, { name: string; units: number; revenue: Decimal; profit: Decimal }>();
  const total = zero();

  for (const s of sales) {
    const { year, month } = osloParts(s.soldAt);
    const shipNet = exMva(s.shippingChargedNok, s.mvaApplicable, company.mvaRatePct);
    const itemsNet = s.items.reduce((acc, i) => acc.plus(d(i.netNok)), d(0));
    // Satış seviyesinde net (ürün + kargo) ve kâr: kayıtlı (düzenlenebilir) değerler esas
    const saleRev = d(s.netRevenueNok);
    const saleProfit = d(s.profitNok);

    const add = (t: Totals, share: Decimal, units: number, cost: Decimal, rev: Decimal, profit: Decimal, countOrder: boolean) => {
      t.revenue = t.revenue.plus(rev);
      t.cost = t.cost.plus(cost);
      t.fees = t.fees.plus(d(s.paymentFeeNok).times(share));
      t.shippingPaid = t.shippingPaid.plus(d(s.shippingPaidNok).times(share));
      t.shippingCharged = t.shippingCharged.plus(shipNet.times(share));
      t.profit = t.profit.plus(profit);
      t.units += units;
      if (countOrder) t.orders += 1;
    };

    const units = s.items.reduce((a, i) => a + i.quantity - i.refundedQty, 0);
    const yearT = byYear.get(year) ?? zero();
    add(yearT, d(1), units, d(s.costTotalNok), saleRev, saleProfit, true);
    byYear.set(year, yearT);

    if (opts.year && year !== opts.year) continue;

    // Drop bazında: satır payına göre
    const dropShares = new Map<string, { name: string; net: Decimal; cost: Decimal; units: number }>();
    for (const i of s.items) {
      const key = i.variant?.product.dropId ?? "none";
      const name = i.variant?.product.drop?.name ?? "No drop";
      const qty = i.quantity - i.refundedQty;
      const cur = dropShares.get(key) ?? { name, net: d(0), cost: d(0), units: 0 };
      cur.net = cur.net.plus(d(i.netNok));
      cur.cost = cur.cost.plus(d(i.unitCostNok).times(qty));
      cur.units += qty;
      dropShares.set(key, cur);

      const sk = i.variantId ?? i.skuSnapshot ?? i.id;
      const sel = sellers.get(sk) ?? { sku: i.variant?.sku ?? i.skuSnapshot ?? "?", name: i.title ?? "", units: 0, revenue: d(0), profit: d(0) };
      sel.units += qty;
      sel.revenue = sel.revenue.plus(d(i.netNok));
      sel.profit = sel.profit.plus(d(i.profitNok));
      sellers.set(sk, sel);

      const pk = i.variant?.productId ?? i.skuSnapshot ?? i.id;
      const pr = products.get(pk) ?? { name: i.variant?.product.name ?? (i.title ?? "?").split(" · ")[0], units: 0, revenue: d(0), profit: d(0) };
      pr.units += qty;
      pr.revenue = pr.revenue.plus(d(i.netNok));
      pr.profit = pr.profit.plus(d(i.profitNok));
      products.set(pk, pr);
    }

    const inDrop = opts.dropId ? dropShares.has(opts.dropId) : true;
    for (const [key, v] of dropShares) {
      const share = itemsNet.isZero() ? d(1).div(dropShares.size) : v.net.div(itemsNet);
      const rev = v.net.plus(shipNet.times(share));
      const profit = rev.minus(v.cost).minus(d(s.paymentFeeNok).times(share)).minus(d(s.shippingPaidNok).times(share));
      const t = byDrop.get(key) ?? { ...zero(), name: v.name };
      add(t, share, v.units, v.cost, rev, profit, true);
      byDrop.set(key, t);
    }

    if (!inDrop) continue;
    if (opts.dropId) {
      const v = dropShares.get(opts.dropId)!;
      const share = itemsNet.isZero() ? d(1) : v.net.div(itemsNet);
      const rev = v.net.plus(shipNet.times(share));
      const profit = rev.minus(v.cost).minus(d(s.paymentFeeNok).times(share)).minus(d(s.shippingPaidNok).times(share));
      const m = byMonth.get(month) ?? zero();
      add(m, share, v.units, v.cost, rev, profit, true);
      byMonth.set(month, m);
      add(total, share, v.units, v.cost, rev, profit, true);
    } else {
      const m = byMonth.get(month) ?? zero();
      add(m, d(1), units, d(s.costTotalNok), saleRev, saleProfit, true);
      byMonth.set(month, m);
      add(total, d(1), units, d(s.costTotalNok), saleRev, saleProfit, true);
    }
  }

  const incomeTax = company.incomeTaxRatePct ? d(company.incomeTaxRatePct) : null;
  return {
    company,
    total,
    afterTax: incomeTax ? r2(total.profit.times(d(1).minus(incomeTax.div(100)))) : null,
    byDrop: [...byDrop.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.revenue.cmp(a.revenue)),
    byMonth: [...byMonth.entries()].map(([month, v]) => ({ month, ...v })).sort((a, b) => a.month.localeCompare(b.month)),
    byYear: [...byYear.entries()].map(([year, v]) => ({ year, ...v })).sort((a, b) => b.year - a.year),
    bestSellers: [...sellers.values()].sort((a, b) => b.units - a.units).slice(0, 10),
    // Ürün bazında (varyantlar toplanmış): adet, net ciro, kâr
    byProduct: [...products.entries()].map(([id, v]) => ({ id, ...v })).filter((p) => p.units > 0).sort((a, b) => b.profit.cmp(a.profit)),
    years: [...byYear.keys()].sort((a, b) => b - a),
  };
}

export async function stockValuation(companyId: string, dropId?: string) {
  const variants = await db.variant.findMany({
    where: { companyId, archived: false, product: { archived: false, ...(dropId ? { dropId } : {}) } },
    include: { product: { include: { drop: true } } },
    orderBy: [{ product: { name: "asc" } }, { sku: "asc" }],
  });
  const rows = variants.map((v) => {
    const c = effectiveUnitCost({ avgCostNok: v.avgCostNok, estimatedUnitCostNok: v.estimatedUnitCostNok, productEstimatedUnitCostNok: v.product.estimatedUnitCostNok });
    return { v, unitCost: c.cost, source: c.source, value: r2(c.cost.times(Math.max(v.stockQty, 0))) };
  });
  return { rows, total: rows.reduce((s, r) => s.plus(r.value), d(0)) };
}

/** Drop bazında ürün başına tahmini vs gerçek (landed) birim maliyet. */
export async function estimateVsActual(companyId: string, dropId?: string) {
  const products = await db.product.findMany({
    where: { companyId, archived: false, ...(dropId ? { dropId } : {}) },
    include: {
      drop: true,
      variants: {
        include: { purchaseItems: { where: { purchaseOrder: { type: "BULK", status: { not: "CANCELLED" } } } } },
      },
    },
    orderBy: { name: "asc" },
  });
  return products
    .map((p) => {
      let estSum = d(0);
      let estQty = 0;
      let actSum = d(0);
      let actQty = 0;
      for (const v of p.variants) {
        const est = estimatedCost({ estimatedUnitCostNok: v.estimatedUnitCostNok, productEstimatedUnitCostNok: p.estimatedUnitCostNok });
        for (const pi of v.purchaseItems) {
          actSum = actSum.plus(d(pi.landedUnitCostNok).times(pi.quantity));
          actQty += pi.quantity;
          if (est) {
            estSum = estSum.plus(est.times(pi.quantity));
            estQty += pi.quantity;
          }
        }
        if (v.purchaseItems.length === 0 && est) {
          estSum = estSum.plus(est);
          estQty += 1;
        }
      }
      const estimate = estQty ? r2(estSum.div(estQty)) : p.estimatedUnitCostNok ? r2(p.estimatedUnitCostNok) : null;
      const actual = actQty ? r2(actSum.div(actQty)) : null;
      return { id: p.id, name: p.name, drop: p.drop?.name ?? "No drop", estimate, actual, diff: estimate && actual ? r2(actual.minus(estimate)) : null };
    })
    .filter((r) => r.estimate || r.actual);
}

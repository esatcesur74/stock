import "server-only";
import type { Tx } from "@/lib/db";
import type { Company, SaleStatus } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { d, r2 } from "@/lib/money";
import { rateToNok } from "@/lib/fx";
import { isMvaApplicable } from "@/modules/mva/mva";
import { recordMovement } from "@/modules/inventory/stock";
import { effectiveUnitCost } from "@/modules/inventory/costing";
import { estimatePaymentFee, type Overrides } from "@/modules/sales/calc";
import { recalcSale, statusFromRefunds } from "@/modules/sales/service";
import type { ShopifyConfig } from "./client";

// Shopify REST webhook payload'larının kullandığımız kısmı
interface Money {
  amount: string;
}
interface LineItem {
  id: number;
  variant_id: number | null;
  sku: string | null;
  title: string;
  variant_title?: string | null;
  quantity: number;
  price: string;
  total_discount?: string;
  discount_allocations?: { amount: string }[];
  tax_lines?: { price: string }[];
}
export interface ShopifyOrder {
  id: number;
  name: string;
  order_number?: number;
  created_at: string;
  processed_at?: string;
  cancelled_at?: string | null;
  financial_status?: string;
  taxes_included?: boolean;
  currency?: string;
  customer?: { first_name?: string; last_name?: string } | null;
  line_items: LineItem[];
  shipping_lines?: { price: string; discounted_price?: string; discounted_price_set?: { shop_money: Money } }[];
  total_price?: string;
  fulfillments?: { tracking_number?: string | null; tracking_numbers?: string[] }[];
  refunds?: ShopifyRefund[];
}
export interface ShopifyRefund {
  id: number;
  order_id: number;
  refund_line_items: { line_item_id: number; quantity: number; restock_type?: string }[];
}

function mapStatus(o: ShopifyOrder): SaleStatus {
  if (o.cancelled_at) return "CANCELLED";
  switch (o.financial_status) {
    case "paid":
      return "PAID";
    case "refunded":
      return "REFUNDED";
    case "partially_refunded":
      return "PARTIALLY_REFUNDED";
    case "voided":
      return "CANCELLED";
    default:
      return "OPEN";
  }
}

function trackingOf(o: ShopifyOrder): string | null {
  const nums = (o.fulfillments ?? []).flatMap((f) => f.tracking_numbers?.length ? f.tracking_numbers : f.tracking_number ? [f.tracking_number] : []);
  return nums.length ? nums.join(",") : null;
}

function shippingCharged(o: ShopifyOrder) {
  return (o.shipping_lines ?? []).reduce((s, l) => s.plus(d(l.discounted_price ?? l.price)), d(0));
}

/** Birim liste fiyatı MVA dahil olacak şekilde. */
function unitListPrice(li: LineItem, taxesIncluded: boolean) {
  if (taxesIncluded) return d(li.price);
  const tax = (li.tax_lines ?? []).reduce((s, t) => s.plus(d(t.price)), d(0));
  return r2(d(li.price).plus(li.quantity ? tax.div(li.quantity) : 0));
}

function lineDiscount(li: LineItem) {
  if (li.discount_allocations?.length) return li.discount_allocations.reduce((s, a) => s.plus(d(a.amount)), d(0));
  return d(li.total_discount);
}

const ov = (j: unknown): Overrides => (j && typeof j === "object" ? (j as Overrides) : {});

/** orders/create ve orders/updated. İlk gelişte satırları ve stok düşüşünü oluşturur. */
export async function upsertShopifyOrder(tx: Tx, company: Company, cfg: ShopifyConfig, o: ShopifyOrder, opts: { skipStock?: boolean } = {}) {
  const externalId = String(o.id);
  const soldAt = new Date(o.processed_at ?? o.created_at);
  const existing = await tx.sale.findUnique({
    where: { companyId_channel_externalId: { companyId: company.id, channel: "SHOPIFY", externalId } },
    include: { items: true },
  });
  const status = mapStatus(o);
  // Shopify tutarları mağaza para biriminde gelir (ör. EUR): satış günündeki Norges Bank kuruyla NOKa çevrilir.
  const currency = (o.currency || company.shopCurrency || "NOK").toUpperCase();
  const fx = existing && existing.currency === currency ? d(existing.fxRate) : d(await rateToNok(currency, soldAt));
  const nok = (v: Parameters<typeof d>[0]) => r2(d(v).times(fx));
  const shipCharged = nok(shippingCharged(o));

  if (existing) {
    const o2 = ov(existing.overrides);
    const updated = await tx.sale.update({
      where: { id: existing.id },
      data: {
        status: existing.items.some((i) => i.refundedQty > 0) && status !== "CANCELLED" ? existing.status : status,
        ...(o2.shippingChargedNok ? {} : { shippingChargedNok: shipCharged.toFixed(2) }),
        ...(o2.trackingNo || !trackingOf(o) ? {} : { trackingNo: trackingOf(o) }),
        raw: o as object,
      },
    });
    if (status === "CANCELLED" && existing.status !== "CANCELLED") await restockAll(tx, company.id, existing.id);
    await recalcSale(tx, company.id, existing.id);
    return updated;
  }

  const taxesIncluded = o.taxes_included ?? true;
  const sale = await tx.sale.create({
    data: {
      companyId: company.id,
      channel: "SHOPIFY",
      externalId,
      orderNumber: o.name,
      soldAt,
      status,
      currency,
      fxRate: fx.toFixed(6),
      mvaApplicable: isMvaApplicable(soldAt, company.mvaRegisteredFrom),
      customerName: [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(" ") || null,
      shippingChargedNok: shipCharged.toFixed(2),
      trackingNo: trackingOf(o),
      raw: o as object,
    },
  });

  for (const li of o.line_items) {
    const variant =
      (li.variant_id &&
        (await tx.variant.findFirst({
          where: { companyId: company.id, shopifyVariantId: String(li.variant_id) },
          include: { product: true },
        }))) ||
      (li.sku ? await tx.variant.findFirst({ where: { companyId: company.id, sku: li.sku }, include: { product: true } }) : null);

    const ec = variant
      ? effectiveUnitCost({ avgCostNok: variant.avgCostNok, estimatedUnitCostNok: variant.estimatedUnitCostNok, productEstimatedUnitCostNok: variant.product.estimatedUnitCostNok })
      : { cost: d(0), source: "NONE" as const };
    const cost = ec.cost;

    const item = await tx.saleItem.create({
      data: {
        companyId: company.id,
        saleId: sale.id,
        variantId: variant?.id ?? null,
        externalId: String(li.id),
        skuSnapshot: li.sku,
        title: [li.title, li.variant_title].filter(Boolean).join(" · "),
        quantity: li.quantity,
        listPriceNok: nok(unitListPrice(li, taxesIncluded)).toFixed(2),
        discountNok: nok(lineDiscount(li)).toFixed(2),
        unitCostNok: cost.toFixed(2),
        costSource: ec.source,
      },
    });

    if (variant && status !== "CANCELLED" && !opts.skipStock) {
      await recordMovement(tx, {
        companyId: company.id,
        variantId: variant.id,
        qtyDelta: -li.quantity,
        type: "SALE",
        saleItemId: item.id,
        reason: `Shopify ${o.name}`,
      });
    }
  }

  const gross = nok(o.total_price ?? 0);
  await tx.sale.update({ where: { id: sale.id }, data: { paymentFeeNok: estimatePaymentFee(gross, cfg.feePct ?? 0, cfg.feeFixed ?? 0).toFixed(2) } });
  const final = await recalcSale(tx, company.id, sale.id);
  await logAudit(tx, { companyId: company.id, entity: "Sale", entityId: sale.id, action: "CREATE", after: final, source: "SHOPIFY" });
  return final;
}

/** refunds/create: iade adetini yazar, restock varsa stoğa geri ekler. */
export async function applyShopifyRefund(tx: Tx, companyId: string, refund: ShopifyRefund, opts: { skipStock?: boolean } = {}) {
  const sale = await tx.sale.findUnique({
    where: { companyId_channel_externalId: { companyId, channel: "SHOPIFY", externalId: String(refund.order_id) } },
    include: { items: true },
  });
  if (!sale) return null;

  for (const rli of refund.refund_line_items) {
    const item = sale.items.find((i) => i.externalId === String(rli.line_item_id));
    if (!item) continue;
    await tx.saleItem.update({ where: { id: item.id }, data: { refundedQty: { increment: rli.quantity } } });
    item.refundedQty += rli.quantity;
    if (item.variantId && rli.restock_type !== "no_restock" && !opts.skipStock) {
      await recordMovement(tx, {
        companyId,
        variantId: item.variantId,
        qtyDelta: rli.quantity,
        type: "RETURN",
        unitCostNok: item.unitCostNok,
        saleItemId: item.id,
        reason: `Shopify iade ${sale.orderNumber ?? ""}`.trim(),
      });
    }
  }
  await tx.sale.update({ where: { id: sale.id }, data: { status: statusFromRefunds(sale.items, sale.status) } });
  return recalcSale(tx, companyId, sale.id);
}

/** İptal: henüz iade edilmemiş adetleri stoğa geri koyar. */
async function restockAll(tx: Tx, companyId: string, saleId: string) {
  const items = await tx.saleItem.findMany({ where: { saleId } });
  for (const i of items) {
    const remaining = i.quantity - i.refundedQty;
    if (!i.variantId || remaining <= 0) continue;
    const hadSale = await tx.stockMovement.count({ where: { saleItemId: i.id, type: "SALE" } });
    if (!hadSale) continue;
    await recordMovement(tx, { companyId, variantId: i.variantId, qtyDelta: remaining, type: "RETURN", unitCostNok: i.unitCostNok, saleItemId: i.id, reason: "Shopify iptal" });
    await tx.saleItem.update({ where: { id: i.id }, data: { refundedQty: i.quantity } });
  }
}

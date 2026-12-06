import "server-only";
import { db } from "@/lib/db";
import { prefetchRates } from "@/lib/fx";
import { receiveOrder } from "@/modules/purchasing/service";
import { createManualSale } from "@/modules/sales/manual";
import { upsertShopifyOrder, type ShopifyOrder } from "@/modules/integrations/shopify/orders";
import { loadShopifyConfig } from "@/modules/integrations/shopify/sync";
import type { ShopifyConfig } from "@/modules/integrations/shopify/client";

/**
 * Sample data to try the app with. Everything is marked "TEST" (products "[TEST] …",
 * order numbers "TEST-…") so removeTestData can delete it without touching real data.
 */
const PREFIX = "[TEST]";
const DROP = "TEST drop";
const SUPPLIER = "TEST supplier";
const PO_REF = "TEST-PO";

const PRODUCTS = [
  { name: `${PREFIX} Heavy hoodie`, category: "Hoodie", nok: 899, eur: 79, usd: 14, kg: 0.8, est: 210, skus: ["S", "M", "L"], qty: 60 },
  { name: `${PREFIX} Logo cap`, category: "Accessories", nok: 349, eur: 29, usd: 4, kg: 0.15, est: 60, skus: ["OS"], qty: 40 },
  { name: `${PREFIX} Tote bag`, category: "Accessories", nok: 249, eur: 19, usd: 2.5, kg: 0.2, est: 40, skus: ["OS"], qty: 50 },
];

const CITIES = [
  { city: "Berlin", province: "Berlin", country: "Germany" },
  { city: "Amsterdam", province: "North Holland", country: "Netherlands" },
  { city: "Paris", province: "Île-de-France", country: "France" },
  { city: "Stockholm", province: "Stockholm", country: "Sweden" },
  { city: "Oslo", province: "Oslo", country: "Norway" },
  { city: "Copenhagen", province: "Capital Region", country: "Denmark" },
];

// Deterministic pseudo-random so the data looks the same each time
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

export async function hasTestData(companyId: string) {
  return (await db.product.count({ where: { companyId, name: { startsWith: PREFIX } } })) > 0;
}

export async function loadTestData(companyId: string, profileId: string) {
  if (await hasTestData(companyId)) throw new Error("Test data is already loaded");
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  const cfg: ShopifyConfig = (await loadShopifyConfig(companyId)) ?? { shop: "test", apiVersion: "", feePct: 2, feeFixed: 2.02 };
  const now = new Date();
  const start = new Date(now.getTime() - 150 * 86_400_000);
  await prefetchRates("EUR", start, now);

  // Products, purchase and receipt
  const variants = await db.$transaction(
    async (tx) => {
      const drop = await tx.drop.create({ data: { companyId, name: DROP, season: "Winter", startsAt: start } });
      const supplier = await tx.supplier.create({ data: { companyId, name: SUPPLIER, platform: "ALIBABA" } });
      const all: { id: string; sku: string; title: string; nok: number; eur: number }[] = [];
      const po = await tx.purchaseOrder.create({
        data: {
          companyId,
          dropId: drop.id,
          supplierId: supplier.id,
          reference: PO_REF,
          type: "BULK",
          status: "ORDERED",
          orderDate: new Date(start.getTime() - 30 * 86_400_000),
          usdNokRate: "10.90",
          shippingNok: "2400",
          customsNok: "900",
          importMvaNok: "2600",
          allocation: "BY_WEIGHT",
        },
      });
      let n = 0;
      for (const p of PRODUCTS) {
        const product = await tx.product.create({
          data: { companyId, dropId: drop.id, name: p.name, category: p.category, estimatedUnitCostNok: String(p.est) },
        });
        for (const size of p.skus) {
          const sku = `TEST-${++n}`;
          const v = await tx.variant.create({
            data: { companyId, productId: product.id, sku, size, salePriceNok: String(p.nok), shopPrice: String(p.eur), weightKg: String(p.kg) },
          });
          await tx.purchaseItem.create({
            data: { companyId, purchaseOrderId: po.id, variantId: v.id, quantity: Math.round(p.qty / p.skus.length), unitPriceUsd: String(p.usd), unitWeightKg: String(p.kg) },
          });
          all.push({ id: v.id, sku, title: `${p.name.replace(PREFIX, "").trim()}${p.skus.length > 1 ? ` · ${size}` : ""}`, nok: p.nok, eur: p.eur });
        }
      }
      await receiveOrder(tx, companyId, po.id, profileId);
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { receivedAt: start } });
      await tx.stockMovement.updateMany({ where: { companyId, purchaseItem: { purchaseOrderId: po.id } }, data: { createdAt: start } });
      return all;
    },
    { timeout: 60_000 },
  );

  // Online orders (EUR, through the same code as real Shopify orders)
  const rand = rng(42);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const customers = Array.from({ length: 14 }, (_, i) => ({ id: 900000 + i, first_name: `Test${i + 1}`, last_name: "Customer", addr: pick(CITIES) }));
  for (let i = 0; i < 26; i++) {
    const soldAt = new Date(start.getTime() + rand() * (now.getTime() - start.getTime() - 86_400_000));
    const c = pick(customers);
    const lines = Array.from({ length: rand() < 0.3 ? 2 : 1 }, () => pick(variants));
    const items = lines.map((v, j) => ({ id: 7000000 + i * 10 + j, variant_id: null, sku: v.sku, title: v.title, quantity: 1, price: v.eur.toFixed(2), discount_allocations: [] as { amount: string }[] }));
    if (i % 7 === 3) items[0].discount_allocations = [{ amount: (lines[0].eur * 0.15).toFixed(2) }];
    const ship = 6.9;
    const total = items.reduce((s, it) => s + Number(it.price) - Number(it.discount_allocations[0]?.amount ?? 0), 0) + ship;
    const order: ShopifyOrder & Record<string, unknown> = {
      id: 5000000 + i,
      name: `#TEST-${1001 + i}`,
      created_at: soldAt.toISOString(),
      processed_at: soldAt.toISOString(),
      financial_status: "paid",
      taxes_included: true,
      currency: "EUR",
      customer: { id: c.id, first_name: c.first_name, last_name: c.last_name } as ShopifyOrder["customer"],
      shipping_address: c.addr,
      source_name: "web",
      referring_site: pick(["https://www.instagram.com/", "https://www.google.com/", "", "https://www.tiktok.com/"]),
      line_items: items,
      shipping_lines: [{ price: ship.toFixed(2) }],
      total_price: total.toFixed(2),
    };
    await db.$transaction((tx) => upsertShopifyOrder(tx, company, cfg, order), { timeout: 30_000 });
  }

  // Pop-up sales (NOK)
  for (let i = 0; i < 12; i++) {
    const soldAt = new Date(start.getTime() + (40 + Math.floor(i / 6) * 60) * 86_400_000 + (i % 6) * 3_600_000);
    const lines = Array.from({ length: rand() < 0.4 ? 2 : 1 }, () => ({ variantId: pick(variants).id, quantity: 1 }));
    await db.$transaction((tx) => createManualSale(tx, companyId, profileId, { channel: "POPUP", soldAt, orderNumber: `TEST-POP-${i + 1}`, lines }), { timeout: 30_000 });
  }

  // Stock movements at the sale date instead of today
  const sales = await db.sale.findMany({ where: { companyId, OR: [{ orderNumber: { startsWith: "TEST-" } }, { orderNumber: { startsWith: "#TEST-" } }] }, include: { items: true } });
  for (const s of sales) {
    await db.stockMovement.updateMany({ where: { saleItemId: { in: s.items.map((i) => i.id) } }, data: { createdAt: s.soldAt } });
  }
  return { products: PRODUCTS.length, variants: variants.length, sales: sales.length };
}

export async function removeTestData(companyId: string) {
  return db.$transaction(
    async (tx) => {
      const sales = await tx.sale.deleteMany({ where: { companyId, OR: [{ orderNumber: { startsWith: "TEST-" } }, { orderNumber: { startsWith: "#TEST-" } }] } });
      await tx.purchaseOrder.deleteMany({ where: { companyId, reference: PO_REF } });
      const products = await tx.product.deleteMany({ where: { companyId, name: { startsWith: PREFIX } } });
      await tx.drop.deleteMany({ where: { companyId, name: DROP } });
      await tx.supplier.deleteMany({ where: { companyId, name: SUPPLIER } });
      return { sales: sales.count, products: products.count };
    },
    { timeout: 60_000 },
  );
}

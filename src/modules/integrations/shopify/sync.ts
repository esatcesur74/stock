import "server-only";
import { db } from "@/lib/db";
import { decryptJson } from "@/lib/crypto";
import { logAudit } from "@/lib/audit";
import { prefetchRates, rateToNok } from "@/lib/fx";
import { d, r2 } from "@/lib/money";
import { shopifyGraphql, shopifyRestGet, type ShopifyConfig } from "./client";
import { applyShopifyRefund, upsertShopifyOrder, type ShopifyOrder } from "./orders";

export async function loadShopifyConfig(companyId: string): Promise<ShopifyConfig | null> {
  const integ = await db.integration.findUnique({ where: { companyId_provider: { companyId, provider: "SHOPIFY" } } });
  if (!integ || !integ.active) return null;
  return decryptJson<ShopifyConfig>(integ.configEncrypted);
}

/** Mağaza para birimini (ör. EUR) okur ve şirkete kaydeder. */
export async function syncShopCurrency(companyId: string, cfg: ShopifyConfig) {
  const data: { shop: { currencyCode: string } } = await shopifyGraphql(cfg, "{ shop { currencyCode } }");
  const cur = data.shop.currencyCode.toUpperCase();
  await db.company.update({ where: { id: companyId }, data: { shopCurrency: cur } });
  return cur;
}

interface VariantNode {
  legacyResourceId: string;
  sku: string | null;
  price: string;
  title: string;
  selectedOptions: { name: string; value: string }[];
  inventoryItem: { legacyResourceId: string } | null;
  product: { legacyResourceId: string; title: string; productType: string | null };
}

const VARIANTS_QUERY = `query Variants($after: String) {
  productVariants(first: 200, after: $after) {
    nodes {
      legacyResourceId sku price title
      selectedOptions { name value }
      inventoryItem { legacyResourceId }
      product { legacyResourceId title productType }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const SIZE = /^(size|beden|størrelse|storlek)$/i;
const COLOR = /^(colou?r|renk|farge|färg)$/i;

/**
 * Shopify varyantlarını SKU ile eşleştirir (shopify_variant_id yazar).
 * importMissing ise eşleşmeyenler için ürün/varyant oluşturur.
 */
export async function syncShopifyProducts(companyId: string, profileId: string, importMissing: boolean) {
  const cfg = await loadShopifyConfig(companyId);
  if (!cfg) throw new Error("Shopify is not connected");

  const nodes: VariantNode[] = [];
  let after: string | null = null;
  do {
    const data: { productVariants: { nodes: VariantNode[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } =
      await shopifyGraphql(cfg, VARIANTS_QUERY, { after });
    nodes.push(...data.productVariants.nodes);
    after = data.productVariants.pageInfo.hasNextPage ? data.productVariants.pageInfo.endCursor : null;
  } while (after);

  const cur = await syncShopCurrency(companyId, cfg);
  const fx = d(await rateToNok(cur, new Date()));
  const toNok = (p: string) => r2(d(p).times(fx)).toFixed(2);

  let matched = 0;
  let created = 0;
  let skipped = 0;

  for (const n of nodes) {
    const shopifyIds = { shopifyVariantId: n.legacyResourceId, shopifyInventoryItemId: n.inventoryItem?.legacyResourceId ?? null };
    const byId = await db.variant.findFirst({ where: { companyId, shopifyVariantId: n.legacyResourceId } });
    const bySku = !byId && n.sku ? await db.variant.findFirst({ where: { companyId, sku: n.sku } }) : null;
    const target = byId ?? bySku;
    if (target) {
      // Önceki sürüm mağaza fiyatını (EUR) NOK diye kaydetmişti: fiyat aynen Shopify fiyatıysa düzelt.
      const wrongPrice = cur !== "NOK" && d(target.salePriceNok).eq(d(n.price));
      await db.variant.update({ where: { id: target.id }, data: { ...shopifyIds, shopPrice: n.price, ...(wrongPrice ? { salePriceNok: toNok(n.price) } : {}) } });
      matched++;
      continue;
    }
    if (!importMissing || !n.sku) {
      skipped++;
      continue;
    }
    const size = n.selectedOptions.find((o) => SIZE.test(o.name))?.value ?? null;
    const color = n.selectedOptions.find((o) => COLOR.test(o.name))?.value ?? null;
    await db.$transaction(async (tx) => {
      let product = await tx.product.findFirst({ where: { companyId, shopifyProductId: n.product.legacyResourceId } });
      if (!product) {
        product = await tx.product.create({
          data: { companyId, name: n.product.title, category: n.product.productType || null, shopifyProductId: n.product.legacyResourceId },
        });
        await logAudit(tx, { companyId, profileId, entity: "Product", entityId: product.id, action: "CREATE", after: product, source: "SHOPIFY" });
      }
      const v = await tx.variant.create({
        data: { companyId, productId: product.id, sku: n.sku!, size, color, salePriceNok: toNok(n.price), shopPrice: n.price, ...shopifyIds },
      });
      await logAudit(tx, { companyId, profileId, entity: "Variant", entityId: v.id, action: "CREATE", after: v, source: "SHOPIFY" });
    });
    created++;
  }

  await db.integration.update({ where: { companyId_provider: { companyId, provider: "SHOPIFY" } }, data: { lastSyncAt: new Date() } });
  return { total: nodes.length, matched, created, skipped };
}

const TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED", "REFUNDS_CREATE"] as const;

export async function registerShopifyWebhooks(companyId: string, callbackUrl: string) {
  const cfg = await loadShopifyConfig(companyId);
  if (!cfg) throw new Error("Shopify is not connected");
  const results: string[] = [];
  for (const topic of TOPICS) {
    const data: { webhookSubscriptionCreate: { userErrors: { message: string }[] } } = await shopifyGraphql(
      cfg,
      `mutation Sub($topic: WebhookSubscriptionTopic!, $url: URL!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: { uri: $url, format: JSON }) {
          userErrors { message }
        }
      }`,
      { topic, url: callbackUrl },
    );
    const err = data.webhookSubscriptionCreate.userErrors[0]?.message;
    results.push(`${topic}: ${err ?? "OK"}`);
  }
  return results;
}

/**
 * Geçmiş Shopify siparişlerini içe aktarır. Zaten kayıtlı olanlar güncellenir, kopya oluşmaz.
 * deductStock kapalıysa yeni eklenen eski siparişler stoktan düşülmez (stok sayımı zaten güncelse).
 */
export async function importShopifyOrders(companyId: string, profileId: string, opts: { since?: Date; deductStock: boolean }) {
  const cfg = await loadShopifyConfig(companyId);
  if (!cfg) throw new Error("Shopify is not connected");
  await syncShopCurrency(companyId, cfg);
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  if (company.shopCurrency) await prefetchRates(company.shopCurrency, opts.since ?? new Date("2020-01-01"), new Date());

  const qs = new URLSearchParams({ status: "any", limit: "250", order: "created_at asc" });
  if (opts.since) qs.set("created_at_min", opts.since.toISOString());
  let url: string | null = `/orders.json?${qs}`;
  let added = 0;
  let updated = 0;
  let failed = 0;
  while (url) {
    const page: { data: { orders: ShopifyOrder[] }; next: string | null } = await shopifyRestGet(cfg, url);
    for (const o of page.data.orders) {
      try {
        const res = await db.$transaction(
          async (tx) => {
            const exists = await tx.sale.findUnique({
              where: { companyId_channel_externalId: { companyId, channel: "SHOPIFY", externalId: String(o.id) } },
              select: { id: true },
            });
            const skipStock = !opts.deductStock;
            await upsertShopifyOrder(tx, company, cfg, o, { skipStock });
            if (exists) return "updated" as const;
            for (const r of o.refunds ?? []) await applyShopifyRefund(tx, companyId, { ...r, order_id: o.id }, { skipStock });
            return "added" as const;
          },
          { timeout: 30_000 },
        );
        if (res === "added") added++;
        else updated++;
      } catch {
        failed++;
      }
    }
    url = page.next;
  }
  await db.$transaction((tx) =>
    logAudit(tx, { companyId, profileId, entity: "Sale", entityId: "shopify-import", action: "CREATE", after: { added, updated, failed, deductStock: opts.deductStock }, source: "SHOPIFY" }),
  );
  return { added, updated, failed };
}

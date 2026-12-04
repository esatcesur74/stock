import "server-only";
import { db } from "@/lib/db";
import { decryptJson } from "@/lib/crypto";
import { logAudit } from "@/lib/audit";
import { shopifyGraphql, type ShopifyConfig } from "./client";

export async function loadShopifyConfig(companyId: string): Promise<ShopifyConfig | null> {
  const integ = await db.integration.findUnique({ where: { companyId_provider: { companyId, provider: "SHOPIFY" } } });
  if (!integ || !integ.active) return null;
  return decryptJson<ShopifyConfig>(integ.configEncrypted);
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
  if (!cfg) throw new Error("Shopify bağlı değil");

  const nodes: VariantNode[] = [];
  let after: string | null = null;
  do {
    const data: { productVariants: { nodes: VariantNode[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } =
      await shopifyGraphql(cfg, VARIANTS_QUERY, { after });
    nodes.push(...data.productVariants.nodes);
    after = data.productVariants.pageInfo.hasNextPage ? data.productVariants.pageInfo.endCursor : null;
  } while (after);

  let matched = 0;
  let created = 0;
  let skipped = 0;

  for (const n of nodes) {
    const shopifyIds = { shopifyVariantId: n.legacyResourceId, shopifyInventoryItemId: n.inventoryItem?.legacyResourceId ?? null };
    const byId = await db.variant.findFirst({ where: { companyId, shopifyVariantId: n.legacyResourceId } });
    const bySku = !byId && n.sku ? await db.variant.findFirst({ where: { companyId, sku: n.sku } }) : null;
    const target = byId ?? bySku;
    if (target) {
      await db.variant.update({ where: { id: target.id }, data: shopifyIds });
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
        data: { companyId, productId: product.id, sku: n.sku!, size, color, salePriceNok: n.price, ...shopifyIds },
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
  if (!cfg) throw new Error("Shopify bağlı değil");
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

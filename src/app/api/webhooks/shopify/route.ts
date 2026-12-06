import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { decryptJson } from "@/lib/crypto";
import { normalizeShop, verifyShopifyHmac, type ShopifyConfig } from "@/modules/integrations/shopify/client";
import { rateToNok } from "@/lib/fx";
import { applyShopifyRefund, upsertShopifyOrder, type ShopifyOrder, type ShopifyRefund } from "@/modules/integrations/shopify/orders";

/**
 * Shopify webhook alıcısı: orders/create, orders/updated, orders/cancelled, refunds/create.
 * Şirket X-Shopify-Shop-Domain ile bulunur, imza şirketin API secret'ı ile doğrulanır.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const topic = req.headers.get("x-shopify-topic") ?? "";
  const shop = normalizeShop(req.headers.get("x-shopify-shop-domain") ?? "");
  const hmac = req.headers.get("x-shopify-hmac-sha256");
  const eventId = req.headers.get("x-shopify-webhook-id") ?? req.headers.get("x-shopify-event-id");

  const integ = await db.integration.findFirst({ where: { provider: "SHOPIFY", lookupKey: shop, active: true }, include: { company: true } });
  if (!integ) return NextResponse.json({ error: "unknown shop" }, { status: 404 });

  const cfg = decryptJson<ShopifyConfig>(integ.configEncrypted);
  if (!verifyShopifyHmac(raw, hmac, cfg.apiSecret)) return NextResponse.json({ error: "invalid hmac" }, { status: 401 });

  const payload = JSON.parse(raw);
  const externalId = eventId ?? `${topic}:${payload.id}:${payload.updated_at ?? ""}`;

  // Aynı olay ikinci kez gelirse tekrar işleme
  const seen = await db.webhookEvent.findUnique({ where: { provider_externalId: { provider: "SHOPIFY", externalId } } });
  if (seen?.processedAt) return NextResponse.json({ ok: true, duplicate: true });

  const event =
    seen ?? (await db.webhookEvent.create({ data: { companyId: integ.companyId, provider: "SHOPIFY", externalId, topic, payload } }));

  try {
    // Kuru transaction dışında önceden yükle (ağ isteği tx içinde beklemesin)
    const po = payload as ShopifyOrder;
    if (topic.startsWith("orders/") && po.currency) await rateToNok(po.currency, new Date(po.processed_at ?? po.created_at ?? Date.now()));
    await db.$transaction(
      async (tx) => {
        if (topic === "orders/create" || topic === "orders/updated" || topic === "orders/cancelled" || topic === "orders/paid") {
          await upsertShopifyOrder(tx, integ.company, cfg, payload as ShopifyOrder);
        } else if (topic === "refunds/create") {
          await applyShopifyRefund(tx, integ.companyId, payload as ShopifyRefund);
        }
      },
      { timeout: 20_000 },
    );
    await db.webhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date(), error: null } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await db.webhookEvent.update({ where: { id: event.id }, data: { error: message.slice(0, 1000) } });
    // 500 → Shopify tekrar dener
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}

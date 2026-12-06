import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export interface ShopifyConfig {
  shop: string; // xxx.myshopify.com
  /** Eski tip custom app: shpat_… token. */
  accessToken?: string;
  /** Dev Dashboard uygulaması: client credentials ile token alınır. */
  clientId?: string;
  /** Webhook HMAC doğrulaması için de kullanılır (API secret / client secret). */
  apiSecret?: string;
  apiVersion: string;
  feePct: number;
  feeFixed: number;
}

export const DEFAULT_API_VERSION = "2026-10";

export function normalizeShop(shop: string) {
  return shop.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
}

export function verifyShopifyHmac(rawBody: string, hmacHeader: string | null, secret: string | undefined) {
  if (!hmacHeader || !secret) return false;
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const given = Buffer.from(hmacHeader, "base64");
  return given.length === digest.length && timingSafeEqual(given, digest);
}

const tokenCache = new Map<string, { token: string; expires: number }>();

async function getAccessToken(cfg: ShopifyConfig): Promise<string> {
  if (cfg.accessToken) return cfg.accessToken;
  if (!cfg.clientId || !cfg.apiSecret) throw new Error("Shopify access token or client id/secret required");
  const cached = tokenCache.get(cfg.shop);
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch(`https://${cfg.shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: cfg.clientId, client_secret: cfg.apiSecret }),
  });
  if (!res.ok) throw new Error(`Could not get Shopify token (${res.status})`);
  const json = (await res.json()) as { access_token: string; expires_in?: number };
  tokenCache.set(cfg.shop, { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 });
  return json.access_token;
}

export async function shopifyGraphql<T>(cfg: ShopifyConfig, query: string, variables?: Record<string, unknown>): Promise<T> {
  const token = await getAccessToken(cfg);
  const res = await fetch(`https://${cfg.shop}/admin/api/${cfg.apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Shopify API error (${res.status})`);
  const json = (await res.json()) as { data?: T; errors?: unknown };
  if (json.errors) throw new Error(`Shopify API: ${JSON.stringify(json.errors).slice(0, 300)}`);
  return json.data as T;
}

/** REST Admin API GET; Link başlığındaki sonraki sayfa adresini de döndürür. */
export async function shopifyRestGet<T>(cfg: ShopifyConfig, pathOrUrl: string): Promise<{ data: T; next: string | null }> {
  const token = await getAccessToken(cfg);
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `https://${cfg.shop}/admin/api/${cfg.apiVersion}${pathOrUrl}`;
  const res = await fetch(url, { headers: { "X-Shopify-Access-Token": token }, cache: "no-store" });
  if (!res.ok) throw new Error(`Shopify API error (${res.status})`);
  const next = res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
  return { data: (await res.json()) as T, next };
}

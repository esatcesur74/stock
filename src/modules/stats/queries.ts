import "server-only";
import { db } from "@/lib/db";
import { d } from "@/lib/money";
import type { Decimal } from "@/lib/money";
import { shopifyGraphql } from "@/modules/integrations/shopify/client";
import { loadShopifyConfig } from "@/modules/integrations/shopify/sync";

interface RawOrder {
  email?: string | null;
  customer?: { id?: number; email?: string | null } | null;
  shipping_address?: { city?: string | null; province?: string | null; country?: string | null; country_code?: string | null } | null;
  billing_address?: { city?: string | null; country?: string | null } | null;
  source_name?: string | null;
  referring_site?: string | null;
}

export interface Row {
  key: string;
  orders: number;
  revenue: Decimal;
}

function add(map: Map<string, Row>, key: string, revenue: Decimal) {
  const r = map.get(key) ?? { key, orders: 0, revenue: d(0) };
  r.orders++;
  r.revenue = r.revenue.plus(revenue);
  map.set(key, r);
}
const top = (m: Map<string, Row>, n = 10) => [...m.values()].sort((a, b) => b.orders - a.orders || b.revenue.cmp(a.revenue)).slice(0, n);

function titleCase(s: string) {
  return s.trim().toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());
}

function customerKey(raw: RawOrder | null, name: string | null) {
  if (raw?.customer?.id) return `id:${raw.customer.id}`;
  const email = raw?.customer?.email ?? raw?.email;
  if (email) return `e:${email.toLowerCase()}`;
  return name ? `n:${name.toLowerCase()}` : null;
}

/** Satış verisinden müşteri ve konum istatistikleri. */
export async function salesStats(companyId: string, from?: Date) {
  // Yeni/tekrar ayrımı için tüm geçmiş gerekli
  const all = await db.sale.findMany({
    where: { companyId, status: { not: "CANCELLED" } },
    select: { id: true, channel: true, soldAt: true, grossTotalNok: true, profitNok: true, customerName: true, raw: true },
    orderBy: { soldAt: "asc" },
  });

  const firstOrder = new Map<string, string>(); // müşteri → ilk satış id
  const ordersPerCustomer = new Map<string, number>();
  for (const s of all) {
    const k = customerKey(s.raw as RawOrder | null, s.customerName);
    if (!k) continue;
    if (!firstOrder.has(k)) firstOrder.set(k, s.id);
  }

  const inPeriod = all.filter((s) => !from || s.soldAt >= from);
  const cities = new Map<string, Row>();
  const regions = new Map<string, Row>();
  const countries = new Map<string, Row>();
  const channels = new Map<string, Row>();
  const sources = new Map<string, Row>();
  const months = new Map<string, Row>();
  const weekdays = new Map<string, Row>();
  let revenue = d(0);
  let profit = d(0);
  let newCustomers = 0;
  let returningOrders = 0;
  let unknownCustomer = 0;

  for (const s of inPeriod) {
    const raw = s.raw as RawOrder | null;
    const gross = d(s.grossTotalNok);
    revenue = revenue.plus(gross);
    profit = profit.plus(d(s.profitNok));
    add(channels, s.channel, gross);

    const addr = raw?.shipping_address ?? raw?.billing_address ?? null;
    if (s.channel === "SHOPIFY") {
      add(cities, addr?.city ? titleCase(addr.city) : "Unknown", gross);
      add(regions, raw?.shipping_address?.province ? titleCase(raw.shipping_address.province) : "Bilinmiyor", gross);
      add(countries, addr?.country ?? "Bilinmiyor", gross);
      const ref = raw?.referring_site ? new URL(raw.referring_site, "https://x").hostname.replace(/^www\./, "") : null;
      add(sources, ref && ref !== "x" ? ref : raw?.source_name === "web" ? "Direct / unknown" : (raw?.source_name ?? "Bilinmiyor"), gross);
    }

    const k = customerKey(raw, s.customerName);
    if (!k) unknownCustomer++;
    else {
      ordersPerCustomer.set(k, (ordersPerCustomer.get(k) ?? 0) + 1);
      if (firstOrder.get(k) === s.id) newCustomers++;
      else returningOrders++;
    }

    const oslo = s.soldAt.toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" });
    add(months, oslo.slice(0, 7), gross);
    add(weekdays, s.soldAt.toLocaleDateString("en-GB", { timeZone: "Europe/Oslo", weekday: "long" }), gross);
  }

  const customers = ordersPerCustomer.size;
  const repeatCustomers = [...ordersPerCustomer.values()].filter((n) => n > 1).length;
  const orders = inPeriod.length;

  // En çok satan ürünler
  const items = await db.saleItem.groupBy({
    by: ["title"],
    where: { companyId, sale: { status: { not: "CANCELLED" }, ...(from ? { soldAt: { gte: from } } : {}) } },
    _sum: { quantity: true, refundedQty: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: 10,
  });

  return {
    orders,
    revenue,
    profit,
    aov: orders ? revenue.div(orders) : d(0),
    customers,
    newCustomers,
    returningOrders,
    repeatCustomers,
    unknownCustomer,
    cities: top(cities),
    regions: top(regions),
    countries: top(countries),
    channels: top(channels),
    sources: top(sources),
    months: [...months.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(-12),
    weekdays: top(weekdays, 7),
    topProducts: items.map((i) => ({ title: i.title ?? "—", units: (i._sum.quantity ?? 0) - (i._sum.refundedQty ?? 0) })),
  };
}

interface QlResult {
  shopifyqlQuery: { tableData: { columns: { name: string }[]; rows: unknown } | null; parseErrors: unknown } | null;
}

async function ql(cfg: NonNullable<Awaited<ReturnType<typeof loadShopifyConfig>>>, query: string) {
  const data = await shopifyGraphql<QlResult>(
    cfg,
    `query Q($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }`,
    { q: query },
  );
  const r = data.shopifyqlQuery;
  const errs = r?.parseErrors;
  if (errs && (!Array.isArray(errs) || errs.length)) throw new Error(`ShopifyQL: ${JSON.stringify(errs).slice(0, 200)}`);
  const cols = r?.tableData?.columns.map((c) => c.name) ?? [];
  const rows = (r?.tableData?.rows ?? []) as unknown[];
  // rows: nesne dizisi veya değer dizisi olabilir
  return rows.map((row) =>
    Array.isArray(row) ? Object.fromEntries(cols.map((c, i) => [c, row[i]])) : (row as Record<string, unknown>),
  );
}

/** Shopify ziyaret ve dönüşüm verisi (read_reports izni gerekir). */
export async function shopifyTraffic(companyId: string, days: number) {
  const cfg = await loadShopifyConfig(companyId);
  if (!cfg) return { error: "Shopify is not connected" } as const;
  const since = `SINCE -${days}d UNTIL today`;
  try {
    const [totals, bySource, byDevice] = await Promise.all([
      ql(cfg, `FROM sessions SHOW sessions, conversion_rate, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout ${since}`),
      ql(cfg, `FROM sessions SHOW sessions, conversion_rate GROUP BY referrer_source ${since} ORDER BY sessions DESC LIMIT 10`),
      ql(cfg, `FROM sessions SHOW sessions, conversion_rate GROUP BY session_device_type ${since} ORDER BY sessions DESC`),
    ]);
    return { totals: totals[0] ?? {}, bySource, byDevice } as const;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: /access|scope|denied|403/i.test(msg) ? "Add the read_reports scope to the Shopify app to see traffic." : msg } as const;
  }
}

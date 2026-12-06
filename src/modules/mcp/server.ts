import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { encryptJson } from "@/lib/crypto";
import { salesAnalytics, stockValuation } from "@/modules/dashboard/queries";
import { terminSummary } from "@/modules/mva/summary";
import { salesStats } from "@/modules/stats/queries";

/* ───────────── Anahtar ───────────── */

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** Yeni anahtar üretir (eskisini geçersiz kılar). Anahtar şifreli saklanır, arama için hash'i tutulur. */
export async function rotateMcpToken(companyId: string) {
  const token = `ekip_${randomBytes(24).toString("base64url")}`;
  const data = { configEncrypted: encryptJson({ token }), lookupKey: hashToken(token), active: true };
  await db.integration.upsert({
    where: { companyId_provider: { companyId, provider: "MCP" } },
    create: { companyId, provider: "MCP", ...data },
    update: data,
  });
  return token;
}

export async function companyForToken(token: string | null | undefined) {
  if (!token || token.length < 20) return null;
  const integ = await db.integration.findFirst({ where: { provider: "MCP", lookupKey: hashToken(token), active: true } });
  return integ?.companyId ?? null;
}

/* ───────────── Araçlar (salt okunur) ───────────── */

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  run: (companyId: string, a: Args) => Promise<unknown>;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const n = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() && !isNaN(+v) ? +v : undefined);
const dateArg = (v: unknown) => {
  const x = s(v);
  if (!x) return undefined;
  const dt = new Date(x.length === 10 ? `${x}T00:00:00Z` : x);
  return isNaN(dt.getTime()) ? undefined : dt;
};
const osloYear = () => Number(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" }).slice(0, 4));

const TOOLS: Tool[] = [
  {
    name: "profit_summary",
    description:
      "EKIP profit summary: revenue, net revenue (excl. VAT), cost, shipping, payment fees, profit and margin, broken down by month, year and drop, plus best sellers. Amounts in NOK.",
    inputSchema: {
      type: "object",
      properties: {
        year: { type: "number", description: "Year (e.g. 2026). Empty = all years." },
        drop: { type: "string", description: "Drop name (optional)" },
      },
    },
    run: async (companyId, a) => {
      const dropName = s(a.drop);
      const drop = dropName ? await db.drop.findFirst({ where: { companyId, name: { equals: dropName, mode: "insensitive" } } }) : null;
      if (dropName && !drop) return { error: `Drop not found: ${dropName}` };
      const r = await salesAnalytics(companyId, { year: n(a.year), dropId: drop?.id });
      return { total: r.total, afterTax: r.afterTax, byYear: r.byYear, byMonth: r.byMonth, byDrop: r.byDrop, bestSellers: r.bestSellers };
    },
  },
  {
    name: "list_sales",
    description: "Lists sales (date, channel, order no., amounts, profit, status). Newest first.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Start date YYYY-MM-DD" },
        to: { type: "string", description: "End date YYYY-MM-DD (inclusive)" },
        channel: { type: "string", enum: ["SHOPIFY", "VIPPS", "POPUP", "INVOICE", "MANUAL"] },
        limit: { type: "number", description: "Max rows (default 50, max 500)" },
      },
    },
    run: async (companyId, a) => {
      const from = dateArg(a.from);
      const to = dateArg(a.to);
      if (to) to.setUTCDate(to.getUTCDate() + 1);
      const channel = s(a.channel) as "SHOPIFY" | "VIPPS" | "POPUP" | "INVOICE" | "MANUAL" | undefined;
      return db.sale.findMany({
        where: { companyId, ...(channel ? { channel } : {}), soldAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } },
        select: {
          orderNumber: true, channel: true, soldAt: true, status: true, customerName: true,
          grossTotalNok: true, netRevenueNok: true, mvaNok: true, costTotalNok: true,
          shippingChargedNok: true, shippingPaidNok: true, paymentFeeNok: true, profitNok: true, marginPct: true,
        },
        orderBy: { soldAt: "desc" },
        take: Math.min(n(a.limit) ?? 50, 500),
      });
    },
  },
  {
    name: "get_sale",
    description: "One sale in detail: line items, unit cost, returns, shipping and payment records.",
    inputSchema: { type: "object", properties: { orderNumber: { type: "string", description: "Order no., e.g. #1001" } }, required: ["orderNumber"] },
    run: async (companyId, a) => {
      const no = s(a.orderNumber);
      if (!no) return { error: "orderNumber is required" };
      const sale = await db.sale.findFirst({
        where: { companyId, OR: [{ orderNumber: no }, { orderNumber: no.startsWith("#") ? no : `#${no}` }] },
        include: {
          items: { select: { title: true, skuSnapshot: true, quantity: true, refundedQty: true, listPriceNok: true, discountNok: true, netNok: true, unitCostNok: true, costSource: true } },
          shippingCosts: { select: { invoiceDate: true, amountNok: true, grossNok: true, trackingNo: true, description: true } },
          payments: { select: { provider: true, amountNok: true, feeNok: true, occurredAt: true } },
        },
      });
      if (!sale) return { error: `Sale not found: ${no}` };
      return { ...sale, raw: undefined, overrides: undefined, companyId: undefined };
    },
  },
  {
    name: "stock",
    description: "Stock: SKU, product, size, color, quantity, unit cost and stock value. lowOnly returns only items at or below their threshold.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search in product name or SKU" },
        lowOnly: { type: "boolean", description: "Only items at or below the low stock threshold" },
      },
    },
    run: async (companyId, a) => {
      const { rows, total } = await stockValuation(companyId);
      const q = s(a.query)?.toLowerCase();
      const out = rows
        .filter((r) => !q || r.v.sku.toLowerCase().includes(q) || r.v.product.name.toLowerCase().includes(q))
        .filter((r) => !a.lowOnly || r.v.stockQty <= (r.v.lowStockThreshold ?? 0))
        .map((r) => ({
          sku: r.v.sku, product: r.v.product.name, drop: r.v.product.drop?.name ?? null, size: r.v.size, color: r.v.color,
          qty: r.v.stockQty, lowStockThreshold: r.v.lowStockThreshold, salePriceNok: r.v.salePriceNok,
          unitCostNok: r.unitCost, costSource: r.source, valueNok: r.value,
        }));
      return { totalValueNok: total, variants: out };
    },
  },
  {
    name: "purchases",
    description: "Purchase orders: supplier, status, date, FX rate, shipping, customs, import VAT and items.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", description: "DRAFT, ORDERED, RECEIVED, CANCELLED vb." }, limit: { type: "number" } },
    },
    run: async (companyId, a) =>
      db.purchaseOrder.findMany({
        where: { companyId, ...(s(a.status) ? { status: s(a.status) as never } : {}) },
        include: {
          supplier: { select: { name: true } },
          drop: { select: { name: true } },
          items: { select: { quantity: true, unitPriceUsd: true, landedUnitCostNok: true, variant: { select: { sku: true } } } },
        },
        orderBy: { orderDate: "desc" },
        take: Math.min(n(a.limit) ?? 30, 200),
      }),
  },
  {
    name: "mva_summary",
    description: "Two-month Norwegian VAT term (MVA-melding): output VAT, import VAT, shipping input VAT and net VAT payable.",
    inputSchema: {
      type: "object",
      properties: {
        year: { type: "number" },
        termin: { type: "number", description: "1 = Jan-Feb, 2 = Mar-Apr, 3 = May-Jun, 4 = Jul-Aug, 5 = Sep-Oct, 6 = Nov-Dec" },
      },
      required: ["termin"],
    },
    run: async (companyId, a) => {
      const termin = n(a.termin);
      if (!termin || termin < 1 || termin > 6) return { error: "termin must be 1-6" };
      return terminSummary(companyId, n(a.year) ?? osloYear(), termin);
    },
  },
  {
    name: "customer_stats",
    description: "Customer and location stats: city, region (fylke), country, channel, new vs repeat customers, average order, best sellers.",
    inputSchema: { type: "object", properties: { days: { type: "number", description: "Last N days (empty = all time)" } } },
    run: async (companyId, a) => {
      const days = n(a.days);
      return salesStats(companyId, days ? new Date(Date.now() - days * 86400_000) : undefined);
    },
  },
];

/* ───────────── JSON-RPC (MCP Streamable HTTP, durumsuz) ───────────── */

interface RpcReq {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: { protocolVersion?: string; name?: string; arguments?: Args };
}

const ok = (id: RpcReq["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: RpcReq["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export async function handleRpc(companyId: string, msg: RpcReq) {
  switch (msg.method) {
    case "initialize":
      return ok(msg.id, {
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "ekip", version: "1.0.0" },
        instructions:
          "EKIP: stock, purchasing, sales, profit and VAT data for a Norwegian clothing brand. All amounts are NOK. Profit = net revenue excl. VAT minus product cost (landed cost), shipping paid and payment fees. Read-only.",
      });
    case "ping":
      return ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
      try {
        const result = await tool.run(companyId, msg.params?.arguments ?? {});
        return ok(msg.id, { content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (e) {
        return ok(msg.id, { content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
      }
    }
    default:
      return fail(msg.id, -32601, `Unsupported method: ${msg.method}`);
  }
}

export type { RpcReq };

import "server-only";
import { db } from "@/lib/db";
import { Decimal, d } from "@/lib/money";
import type { SaleChannel } from "@/generated/prisma/client";
import { terminRange } from "./mva";

export interface TerminSummary {
  year: number;
  termin: number;
  from: Date;
  to: Date; // hariç
  /** Utgående MVA (satışlar, %25) */
  outputBase: Decimal;
  outputMva: Decimal;
  byChannel: { channel: SaleChannel; base: Decimal; mva: Decimal; count: number }[];
  /** MVA kaydı dışındaki (MVA'sız) satışlar */
  exemptSales: Decimal;
  /** Innførsels-MVA (Alibaba ithalatı) — ayrı tutulur, tamamen indirilebilir */
  importMva: Decimal;
  importOrders: { id: string; reference: string | null; date: Date; mva: Decimal }[];
  /** Yurtiçi inngående MVA: kargo kayıtları */
  inputMvaShipping: Decimal;
  /** Ödenecek (+) / geri alınacak (−): utgående − innførsels − inngående */
  netPayable: Decimal;
}

export async function terminSummary(companyId: string, year: number, termin: number): Promise<TerminSummary> {
  const { from, to } = terminRange(year, termin);
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  const regFrom = company.mvaRegisteredFrom;

  const sales = await db.sale.groupBy({
    by: ["channel", "mvaApplicable"],
    where: { companyId, soldAt: { gte: from, lt: to }, status: { not: "CANCELLED" } },
    _sum: { mvaNok: true, grossTotalNok: true },
    _count: true,
  });
  const byChannel = new Map<SaleChannel, { base: Decimal; mva: Decimal; count: number }>();
  let exemptSales = d(0);
  for (const g of sales) {
    const gross = d(g._sum.grossTotalNok);
    const mva = d(g._sum.mvaNok);
    if (!g.mvaApplicable) {
      exemptSales = exemptSales.plus(gross);
      continue;
    }
    const cur = byChannel.get(g.channel) ?? { base: d(0), mva: d(0), count: 0 };
    byChannel.set(g.channel, { base: cur.base.plus(gross.minus(mva)), mva: cur.mva.plus(mva), count: cur.count + g._count });
  }
  const channels = [...byChannel.entries()].map(([channel, v]) => ({ channel, ...v }));
  const outputBase = channels.reduce((s, c) => s.plus(c.base), d(0));
  const outputMva = channels.reduce((s, c) => s.plus(c.mva), d(0));

  // İthalat MVA'sı: teslim tarihine (yoksa sipariş tarihine) göre, kayıt tarihinden sonrası
  const orders = await db.purchaseOrder.findMany({
    where: { companyId, status: { notIn: ["DRAFT", "CANCELLED"] }, importMvaNok: { gt: 0 } },
    select: { id: true, reference: true, orderDate: true, receivedAt: true, importMvaNok: true },
  });
  const importOrders = orders
    .map((o) => ({ id: o.id, reference: o.reference, date: o.receivedAt ?? o.orderDate, mva: d(o.importMvaNok) }))
    .filter((o) => o.date >= from && o.date < to && (!regFrom || o.date >= regFrom));
  const importMva = importOrders.reduce((s, o) => s.plus(o.mva), d(0));

  const ship = await db.shippingCost.findMany({
    where: { companyId, invoiceDate: { gte: from, lt: to, ...(regFrom ? { gte: from > regFrom ? from : regFrom } : {}) } },
    select: { grossNok: true, amountNok: true },
  });
  const inputMvaShipping = ship.reduce((s, c) => (c.grossNok ? s.plus(d(c.grossNok).minus(d(c.amountNok))) : s), d(0));

  return {
    year,
    termin,
    from,
    to,
    outputBase,
    outputMva,
    byChannel: channels,
    exemptSales,
    importMva,
    importOrders,
    inputMvaShipping,
    netPayable: outputMva.minus(importMva).minus(inputMvaShipping),
  };
}

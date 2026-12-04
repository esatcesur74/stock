import "server-only";
import { db } from "@/lib/db";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { logAudit } from "@/lib/audit";
import { d } from "@/lib/money";
import { recalcSale } from "@/modules/sales/service";
import { findLedgers, vippsGet, type FeedPage, type VippsConfig } from "./client";

const MAX_PAGES = 30;

export async function loadVippsConfig(companyId: string) {
  const integ = await db.integration.findUnique({ where: { companyId_provider: { companyId, provider: "VIPPS" } } });
  if (!integ || !integ.active) return null;
  return decryptJson<VippsConfig>(integ.configEncrypted);
}

async function saveConfig(companyId: string, cfg: VippsConfig) {
  await db.integration.update({
    where: { companyId_provider: { companyId, provider: "VIPPS" } },
    data: { configEncrypted: encryptJson(cfg), lastSyncAt: new Date() },
  });
}

const kr = (ore: number) => d(ore).div(100).toFixed(2);

/**
 * Report API feed'inden yeni kayıtları çeker:
 *  - funds: capture (satış tahsilatı) ve refund
 *  - fees: capture-fee (pspReference ile capture'a bağlanır)
 * Sonra eşleşmeyen tahsilatları satışlarla otomatik eşleştirir.
 */
export async function syncVipps(companyId: string) {
  const cfg = await loadVippsConfig(companyId);
  if (!cfg) throw new Error("Vipps bağlı değil");
  if (!cfg.ledgerIds?.length) cfg.ledgerIds = await findLedgers(cfg);
  if (!cfg.ledgerIds.length) throw new Error("Vipps ledger bulunamadı (MSN / Vippsnummer kontrol et)");
  cfg.cursors ??= {};

  let imported = 0;
  for (const ledgerId of cfg.ledgerIds) {
    for (const topic of ["funds", "fees"] as const) {
      const key = `${ledgerId}:${topic}`;
      for (let page = 0; page < MAX_PAGES; page++) {
        const cursor = cfg.cursors[key];
        const res = await vippsGet<FeedPage>(cfg, `/report/v2/ledgers/${ledgerId}/${topic}/feed${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
        for (const e of res.items) {
          if (topic === "funds" && (e.entryType === "capture" || e.entryType === "refund")) {
            await db.paymentTransaction.upsert({
              where: { companyId_provider_pspReference_entryType: { companyId, provider: "VIPPS", pspReference: e.pspReference, entryType: e.entryType } },
              create: {
                companyId,
                provider: "VIPPS",
                pspReference: e.pspReference,
                entryType: e.entryType,
                reference: e.reference || null,
                amountNok: kr(e.amount),
                occurredAt: new Date(e.time),
                ledgerDate: e.ledgerDate,
                raw: e as object,
              },
              update: {},
            });
            imported++;
          } else if (topic === "fees" && e.entryType === "capture-fee") {
            // Aynı capture için birden fazla ücret olabilir: her biri ayrı satır
            await db.paymentTransaction.upsert({
              where: { companyId_provider_pspReference_entryType: { companyId, provider: "VIPPS", pspReference: `${e.pspReference}#${e.time}#${e.amount}`, entryType: "fee" } },
              create: {
                companyId,
                provider: "VIPPS",
                pspReference: `${e.pspReference}#${e.time}#${e.amount}`,
                entryType: "fee",
                reference: e.pspReference,
                amountNok: kr(e.amount),
                occurredAt: new Date(e.time),
                ledgerDate: e.ledgerDate,
                raw: e as object,
              },
              update: {},
            });
          }
        }
        if (res.cursor) cfg.cursors[key] = res.cursor;
        if (res.tryLater || res.items.length === 0) break;
      }
    }
  }
  await saveConfig(companyId, cfg);

  await applyFees(companyId);
  const matched = await autoMatch(companyId);
  return { imported, matched };
}

/** capture.feeNok = o capture'a ait ücretlerin toplamı; bağlı satışın ödeme ücretine yazılır. */
async function applyFees(companyId: string) {
  const fees = await db.paymentTransaction.groupBy({
    by: ["reference"],
    where: { companyId, provider: "VIPPS", entryType: "fee" },
    _sum: { amountNok: true },
  });
  for (const f of fees) {
    if (!f.reference) continue;
    const total = d(f._sum.amountNok).abs().toFixed(2);
    const cap = await db.paymentTransaction.findFirst({ where: { companyId, provider: "VIPPS", entryType: "capture", pspReference: f.reference } });
    if (!cap || d(cap.feeNok).eq(total)) continue;
    await db.paymentTransaction.update({ where: { id: cap.id }, data: { feeNok: total } });
    if (cap.saleId) await syncSaleFee(companyId, cap.saleId);
  }
}

/** Satışa bağlı Vipps tahsilatlarının ücret toplamını satışın ödeme ücretine yazar (elle değiştirilmediyse). */
export async function syncSaleFee(companyId: string, saleId: string) {
  const sale = await db.sale.findFirstOrThrow({ where: { id: saleId, companyId } });
  const ov = (sale.overrides ?? {}) as Record<string, boolean>;
  if (ov.paymentFeeNok) return;
  const agg = await db.paymentTransaction.aggregate({ where: { companyId, saleId, entryType: "capture" }, _sum: { feeNok: true } });
  await db.$transaction(async (tx) => {
    await tx.sale.update({ where: { id: saleId }, data: { paymentFeeNok: d(agg._sum.feeNok).toFixed(2) } });
    await recalcSale(tx, companyId, saleId);
  });
}

function osloDay(date: Date) {
  return date.toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" });
}

/**
 * Otomatik eşleştirme:
 *  1) Vipps referansı = satışın sipariş/fiş no'su
 *  2) Aynı gün (Oslo), aynı brüt tutar, VIPPS/POPUP kanalı, henüz ödeme bağlı değil — tek aday varsa
 */
export async function autoMatch(companyId: string) {
  const open = await db.paymentTransaction.findMany({ where: { companyId, provider: "VIPPS", entryType: "capture", saleId: null } });
  let matched = 0;
  for (const p of open) {
    let saleId: string | null = null;
    if (p.reference) {
      const byRef = await db.sale.findFirst({ where: { companyId, orderNumber: p.reference, status: { not: "CANCELLED" } } });
      saleId = byRef?.id ?? null;
    }
    if (!saleId) {
      const from = new Date(p.occurredAt.getTime() - 36 * 3600 * 1000);
      const to = new Date(p.occurredAt.getTime() + 36 * 3600 * 1000);
      const candidates = await db.sale.findMany({
        where: {
          companyId,
          channel: { in: ["VIPPS", "POPUP"] },
          status: { not: "CANCELLED" },
          soldAt: { gte: from, lte: to },
          grossTotalNok: p.amountNok,
          payments: { none: {} },
        },
      });
      const sameDay = candidates.filter((s) => osloDay(s.soldAt) === osloDay(p.occurredAt));
      if (sameDay.length === 1) saleId = sameDay[0].id;
    }
    if (!saleId) continue;
    await db.paymentTransaction.update({ where: { id: p.id }, data: { saleId, match: "AUTO" } });
    await syncSaleFee(companyId, saleId);
    matched++;
  }
  return matched;
}

export async function linkPayment(companyId: string, profileId: string, paymentId: string, saleId: string | null) {
  const p = await db.paymentTransaction.findFirstOrThrow({ where: { id: paymentId, companyId } });
  if (saleId) await db.sale.findFirstOrThrow({ where: { id: saleId, companyId } });
  await db.paymentTransaction.update({ where: { id: p.id }, data: { saleId, match: saleId ? "MANUAL" : "NONE" } });
  if (p.saleId && p.saleId !== saleId) await syncSaleFee(companyId, p.saleId);
  if (saleId) await syncSaleFee(companyId, saleId);
  await db.$transaction((tx) =>
    logAudit(tx, { companyId, profileId, entity: "PaymentTransaction", entityId: p.id, action: "UPDATE", before: { saleId: p.saleId }, after: { saleId } }),
  );
}

import "server-only";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { parseAmount } from "@/lib/money";
import { autoMatch, syncSaleFee } from "./sync";

/** Basit CSV ayrıştırıcı: tırnaklı alanlar, "," veya ";" ayraç (Excel Norveç ayarı ";" kullanır). */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** "2026-11-04 20:38:15" Oslo saati → UTC Date */
function osloTime(s: string): Date | null {
  const m = s.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  // O andaki Oslo farkını bul (yaz saati dahil)
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Oslo",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(asUtc));
  const g = (t: string) => +(parts.find((p) => p.type === t)?.value ?? 0);
  const shown = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
  return new Date(asUtc - (shown - asUtc));
}

const REQUIRED = ["Type", "Amount", "PSP reference"];

/**
 * Vipps Business Portal → Reports → Settlement report (CSV) içe aktarımı.
 * Capture satırları tahsilat, Refund satırları iade olarak eklenir; Fee sütunu tahsilatın ücretidir.
 * "Fees retained" ve "Payout" satırları atlanır. Aynı dosya tekrar yüklenirse kopya oluşmaz.
 */
export async function importVippsCsv(companyId: string, profileId: string, text: string) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("The file is empty");
  const header = rows[0].map((h) => h.trim());
  const missing = REQUIRED.filter((h) => !header.includes(h));
  if (missing.length) throw new Error(`This is not a Vipps settlement report (missing column: ${missing.join(", ")})`);
  const col = (r: string[], name: string) => {
    const i = header.indexOf(name);
    return i >= 0 ? (r[i] ?? "").trim() : "";
  };

  let added = 0;
  let skipped = 0;
  const feeChanged = new Set<string>();
  for (const r of rows.slice(1)) {
    const type = col(r, "Type").toLowerCase();
    const entryType = type === "capture" ? "capture" : type.startsWith("refund") ? "refund" : null;
    if (!entryType) continue;
    const psp = col(r, "PSP reference");
    const amount = parseAmount(col(r, "Amount"));
    const occurredAt = osloTime(col(r, "Time"));
    if (!psp || !amount || !occurredAt) {
      skipped++;
      continue;
    }
    const fee = (parseAmount(col(r, "Fee")) ?? parseAmount("0")!).abs().toFixed(2);
    const key = { companyId, provider: "VIPPS", pspReference: psp, entryType };
    const existing = await db.paymentTransaction.findUnique({ where: { companyId_provider_pspReference_entryType: key } });
    if (existing) {
      if (entryType === "capture" && existing.feeNok.toFixed(2) !== fee) {
        await db.paymentTransaction.update({ where: { id: existing.id }, data: { feeNok: fee } });
        if (existing.saleId) feeChanged.add(existing.saleId);
      }
      continue;
    }
    await db.paymentTransaction.create({
      data: {
        ...key,
        reference: col(r, "Order ID/Reference") || null,
        amountNok: amount.toFixed(2),
        feeNok: entryType === "capture" ? fee : "0",
        occurredAt,
        ledgerDate: col(r, "Booking date") || null,
        raw: Object.fromEntries(header.filter((h) => h !== "Payout bank account").map((h) => [h, col(r, h)])),
      },
    });
    added++;
  }

  for (const saleId of feeChanged) await syncSaleFee(companyId, saleId);
  const matched = await autoMatch(companyId);
  await db.$transaction((tx) =>
    logAudit(tx, { companyId, profileId, entity: "PaymentTransaction", entityId: "csv-import", action: "CREATE", after: { added, skipped, matched } }),
  );
  return { added, skipped, matched };
}

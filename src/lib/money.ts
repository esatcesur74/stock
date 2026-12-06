import Decimal from "decimal.js";

export { Decimal };

export type Num = Decimal.Value | { toString(): string } | null | undefined;

/** Prisma Decimal, string, number veya null'u decimal.js'e çevirir. */
export function d(v: Num): Decimal {
  if (v === null || v === undefined || v === "") return new Decimal(0);
  if (Decimal.isDecimal(v)) return v as Decimal;
  return new Decimal(typeof v === "number" || typeof v === "string" ? v : v.toString());
}

/** 2 ondalığa yuvarla (NOK/øre). */
export function r2(v: Num): Decimal {
  return d(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function toNum(v: Num): number {
  return d(v).toNumber();
}

const nokFmt = new Intl.NumberFormat("nb-NO", {
  style: "currency",
  currency: "NOK",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const numFmt = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 });

/** "kr 1 234,50" biçiminde NOK. */
export function formatNok(v: Num): string {
  return nokFmt.format(toNum(v));
}

export function formatNum(v: Num): string {
  return numFmt.format(toNum(v));
}

export function formatPct(v: Num): string {
  return `${numFmt.format(toNum(v))} %`;
}

/** Herhangi bir para birimi, ör. EUR "€ 75,00". */
export function formatMoney(v: Num, currency: string): string {
  return new Intl.NumberFormat("nb-NO", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(toNum(v));
}

export function formatUsd(v: Num): string {
  return new Intl.NumberFormat("nb-NO", { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(toNum(v));
}

/** Form girdisini sayıya çevirir: "1 234,50" ve "1234.50" ikisini de kabul eder. */
export function parseAmount(input: FormDataEntryValue | null | undefined): Decimal | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim().replace(/\s/g, "").replace(/kr|NOK|\$/gi, "");
  if (s === "") return null;
  // "1.234,50" ve "1,234.50" ikisi de 1234.50: son ayraç ondalık sayılır
  const normalized = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const n = new Decimal(normalized);
  if (!n.isFinite()) return null;
  return n;
}

import { parseAmount } from "@/lib/money";

export function str(fd: FormData, key: string): string | null {
  const v = fd.get(key);
  if (v === null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** Decimal alanlar için string (Prisma Decimal kabul eder) ya da null. */
export function dec(fd: FormData, key: string): string | null {
  const n = parseAmount(fd.get(key));
  return n === null ? null : n.toString();
}

export function decOr(fd: FormData, key: string, fallback: string | number): string {
  return dec(fd, key) ?? String(fallback);
}

export function int(fd: FormData, key: string): number | null {
  const n = parseAmount(fd.get(key));
  return n === null ? null : Math.trunc(n.toNumber());
}

export function date(fd: FormData, key: string): Date | null {
  const s = str(fd, key);
  return s ? new Date(`${s}T00:00:00Z`) : null;
}

export function isoDate(v: Date | null | undefined): string {
  return v ? v.toISOString().slice(0, 10) : "";
}

/** Prisma Decimal → input defaultValue */
export function dv(v: { toString(): string } | null | undefined): string {
  return v === null || v === undefined ? "" : v.toString();
}

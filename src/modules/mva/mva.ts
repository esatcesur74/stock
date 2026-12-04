import { Decimal, d, r2, type Num } from "@/lib/money";

/** Satış tarihi şirketin MVA kayıt tarihinden sonra mı? */
export function isMvaApplicable(soldAt: Date, registeredFrom: Date | null | undefined): boolean {
  if (!registeredFrom) return false;
  const day = new Date(Date.UTC(soldAt.getUTCFullYear(), soldAt.getUTCMonth(), soldAt.getUTCDate()));
  return day.getTime() >= registeredFrom.getTime();
}

/** MVA dahil tutardan MVA hariç tutar. */
export function exMva(gross: Num, applicable: boolean, ratePct: Num = 25): Decimal {
  if (!applicable) return r2(gross);
  return r2(d(gross).div(d(1).plus(d(ratePct).div(100))));
}

/** İki aylık MVA terminleri: 1 = Oca–Şub, …, 6 = Kas–Ara. */
export function mvaTermin(date: Date): { year: number; termin: number } {
  return { year: date.getUTCFullYear(), termin: Math.floor(date.getUTCMonth() / 2) + 1 };
}

export function terminRange(year: number, termin: number): { from: Date; to: Date } {
  const startMonth = (termin - 1) * 2;
  return { from: new Date(Date.UTC(year, startMonth, 1)), to: new Date(Date.UTC(year, startMonth + 2, 1)) };
}

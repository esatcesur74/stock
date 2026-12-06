import "server-only";

/**
 * Official Norges Bank daily exchange rates (NOK per 1 unit of the currency).
 * For a date without a fixing (weekend, holiday, before 14:15) the last earlier fixing is used.
 */
const cache = new Map<string, { from: string; to: string; obs: Map<string, number> }>();

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => day(new Date(Date.parse(s) + n * 86_400_000));

async function fetchRange(cur: string, from: string, to: string) {
  const url = `https://data.norges-bank.no/api/data/EXR/B.${cur}.NOK.SP?format=csv&startPeriod=${from}&endPeriod=${to}&locale=en&bom=exclude`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not get the ${cur}/NOK rate from Norges Bank (${res.status})`);
  const lines = (await res.text()).trim().split(/\r?\n/);
  const head = lines.shift()?.split(";") ?? [];
  const iDate = head.indexOf("TIME_PERIOD");
  const iVal = head.indexOf("OBS_VALUE");
  const iMult = head.indexOf("UNIT_MULT");
  const obs = new Map<string, number>();
  for (const l of lines) {
    const c = l.split(";");
    const mult = Number(c[iMult] ?? 0);
    obs.set(c[iDate], Number(c[iVal]) / 10 ** mult);
  }
  return obs;
}

/** Loads rates for a period into the cache (use before a bulk import). */
export async function prefetchRates(cur: string, from: Date, to: Date) {
  cur = cur.toUpperCase();
  if (cur === "NOK") return;
  const f = addDays(day(from), -10);
  const t = day(to);
  const c = cache.get(cur);
  if (c && c.from <= f && c.to >= t) return;
  const obs = await fetchRange(cur, f, t);
  if (c) for (const [k, v] of c.obs) obs.set(k, v);
  cache.set(cur, { from: c && c.from < f ? c.from : f, to: c && c.to > t ? c.to : t, obs });
}

/** NOK per 1 unit of `cur` on `date`. */
export async function rateToNok(cur: string | null | undefined, date: Date): Promise<number> {
  cur = (cur || "NOK").toUpperCase();
  if (cur === "NOK") return 1;
  const target = day(date) > day(new Date()) ? day(new Date()) : day(date);
  await prefetchRates(cur, new Date(target), new Date(target));
  const obs = cache.get(cur)!.obs;
  for (let i = 0; i <= 10; i++) {
    const v = obs.get(addDays(target, -i));
    if (v) return v;
  }
  throw new Error(`No ${cur}/NOK rate found for ${target}`);
}

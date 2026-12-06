import "server-only";

/** Vipps MobilePay — Report API (settlement verisi) için yapılandırma. */
export interface VippsConfig {
  clientId: string;
  clientSecret: string;
  subscriptionKey: string; // Ocp-Apim-Subscription-Key
  msn: string; // Merchant Serial Number (satış birimi)
  vippsNumber?: string; // Vippsnummer (pop-up / QR satışları için ayrı ledger olabilir)
  ledgerIds?: string[];
  cursors?: Record<string, string>; // "<ledgerId>:funds" → cursor
  testMode?: boolean;
}

const base = (cfg: VippsConfig) => (cfg.testMode ? "https://apitest.vipps.no" : "https://api.vipps.no");

let cached: { key: string; token: string; expires: number } | null = null;

async function token(cfg: VippsConfig): Promise<string> {
  const key = `${cfg.clientId}:${cfg.msn}`;
  if (cached && cached.key === key && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch(`${base(cfg)}/accesstoken/get`, {
    method: "POST",
    headers: {
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      "Ocp-Apim-Subscription-Key": cfg.subscriptionKey,
      "Merchant-Serial-Number": cfg.msn,
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Could not get Vipps token (${res.status})`);
  const json = (await res.json()) as { access_token: string; expires_in: string | number };
  cached = { key, token: json.access_token, expires: Date.now() + Number(json.expires_in ?? 3600) * 1000 };
  return json.access_token;
}

export async function vippsGet<T>(cfg: VippsConfig, path: string): Promise<T> {
  const res = await fetch(`${base(cfg)}${path}`, {
    headers: {
      Authorization: `Bearer ${await token(cfg)}`,
      "Ocp-Apim-Subscription-Key": cfg.subscriptionKey,
      "Merchant-Serial-Number": cfg.msn,
      "Vipps-System-Name": "ekip-takip",
      "Vipps-System-Version": "1.0.0",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Vipps API ${path} → ${res.status}`);
  return (await res.json()) as T;
}

export interface ReportEntry {
  pspReference: string;
  time: string;
  ledgerDate: string;
  entryType: string;
  reference?: string | null;
  currency: string;
  amount: number; // øre
  recipientHandle?: string;
}

export interface FeedPage {
  items: ReportEntry[];
  cursor?: string;
  tryLater?: boolean;
}

/** MSN ve/veya Vippsnummer için ledger id'lerini bulur. */
export async function findLedgers(cfg: VippsConfig): Promise<string[]> {
  const handles = [`api:${cfg.msn}`, ...(cfg.vippsNumber ? [`NO:${cfg.vippsNumber}`] : [])];
  const ids = new Set<string>();
  for (const h of handles) {
    const res = await vippsGet<{ items: { ledgerId: string }[] }>(cfg, `/settlement/v1/ledgers?settlesForRecipientHandles=${encodeURIComponent(h)}`);
    res.items.forEach((l) => ids.add(l.ledgerId));
  }
  return [...ids];
}

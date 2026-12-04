# EKIP Tracker

Operations and profit tracking for EKIP: products, purchasing with landed cost, stock, sales (Shopify, Vipps MobilePay, manual), shipping costs, MVA summary and dashboard.
Next.js 16 + TypeScript + Prisma 7 + Supabase (Postgres + Auth + Storage). Deployed on Vercel.

## Setup

1. **Create a Supabase project** (region: eu-north-1 Stockholm recommended).
2. Copy `.env.example` to `.env` and fill it in:
   - `DATABASE_URL` (pooler, port 6543) and `DIRECT_URL` (port 5432): Project Settings → Database
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings → API
   - `CRON_SECRET`: a long random value for Vercel Cron (daily Vipps sync)
   - `ENCRYPTION_KEY`: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - `APP_URL`: the public URL of the app
3. Install dependencies and set up the database:
   ```
   npm install
   npm run db:deploy
   ```
4. In the Supabase SQL Editor, run `supabase/rls.sql` and then `supabase/002_payments_storage.sql` once.
5. Supabase → Authentication → URL Configuration: Site URL = `APP_URL`, Redirect URL = `APP_URL/auth/confirm`.
6. `npm run dev` → http://localhost:3000 → sign up → create the company (MVA registration date 01.07.2026).

Vercel: add the same environment variables under Project Settings → Environment Variables. The build command is `npm run build` (it also generates the Prisma client). Keep `ENCRYPTION_KEY` identical across environments, otherwise stored integration keys cannot be decrypted.

## Shopify integration

1. Create an app in Shopify (Dev Dashboard or a custom app in the store admin). Required scopes: `read_orders`, `read_products`, `read_inventory`.
2. Settings → Shopify: enter the store domain, the access token (shpat_…) **or** the client id, and the API/client secret. Keys are stored per company, encrypted with AES-256-GCM.
3. **Match products by SKU**: Shopify variants are linked by SKU. With "also create missing products", unknown ones are added.
4. **Register webhooks**: `orders/create`, `orders/updated`, `orders/cancelled`, `refunds/create` → `APP_URL/api/webhooks/shopify`.
5. Enter the payment fee as a percentage plus a fixed amount; an estimated fee is written to each sale and can be corrected on the sale page.

## Vipps MobilePay

1. portal.vippsmobilepay.com → For developers → API keys: `client_id`, `client_secret`, `Ocp-Apim-Subscription-Key` and the Merchant Serial Number (MSN).
2. Settings → Vipps MobilePay: enter the keys (and the Vippsnummer if you use QR / pop-up payments).
3. Sales → "Vipps payments" → sync. Captures, refunds and fees are imported from the Report API.
   - A payment is matched automatically when its reference equals the order number, or when exactly one Vipps/pop-up sale on the same day has the same amount.
   - Unmatched payments can be linked by hand. The Vipps fee is written to the sale's payment fee unless it was edited manually.
4. With `CRON_SECRET` set on Vercel, the sync runs every night (`vercel.json`).

## Shipping

Shipping costs are entered by hand under **Shipping**: order number, tracking number, carrier, amount. Each cost is linked to its sale and added to the sale's "shipping paid". The page compares shipping charged to customers (excl. MVA) with shipping paid.

## Calculation rules

- **Landed cost (per unit)** = (quantity × USD price × FX rate + allocated shipment/customs/other costs) / quantity. Extra costs are allocated **by weight** by default (unit weight × quantity); without weights, by USD value. Values can be overridden per line.
- **Import MVA** is deductible and never part of cost; it is tracked separately.
- **Costing method**: weighted average per variant. Each variant belongs to one product and each product to one drop, so cost is tracked drop by drop.
- **Estimated cost**: entered manually per product (or variant). It is used in profit calculations until the actual purchase is received; then sales switch to the actual cost automatically. Purchasing and the dashboard show estimate vs actual.
- **Sales**: prices include MVA. If the sale date ≥ MVA registration date, net revenue = gross / 1.25.
  Profit = net revenue (products + shipping charged, excl. MVA) − cost − payment fee − shipping paid. Margin = profit / net revenue.
- **Shipping paid**: after MVA registration only the amount excl. MVA counts against profit (the MVA is deductible).
- **Estimated after-tax profit**: shown on the dashboard if an income tax rate is set in Settings.
- Every automatically calculated field is editable; manually edited fields are kept on recalculation. All changes are written to the `audit_logs` table.

## MVA summary

The **MVA** page shows the six two-month periods of the year: output MVA (25%) by channel, import MVA (separately), deductible MVA on shipping, the net amount to pay or reclaim, and the filing deadline. Compare it with the MVA return in Altinn before filing.

## Security note

Prisma connects to Supabase with a service connection (bypassing RLS), so every query in the app is filtered by `companyId` (`src/lib/auth.ts → getContext`). The policies in `supabase/rls.sql` are a second line of defence for Supabase REST/client access.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm test` | Calculation tests (landed cost, costing, sales, MVA) |
| `npm run typecheck` | TypeScript check |
| `npm run db:migrate` | Create a new migration from schema changes |
| `npm run db:deploy` | Apply migrations to the database |

## Status

Done: products/drops with images, purchasing + landed cost, stock, Shopify, manual sales (pop-up/invoice), Vipps MobilePay, shipping costs, two-month MVA summary, dashboard + Excel/CSV export.
Next: statistics page (regions, new vs returning customers, sessions/conversion), AI access via MCP, user invitations.

# EKIP Takip — Şema ve Klasör Yapısı Önerisi

Durum: **onaylandı (02.12.2026)**, şu değişikliklerle:
- Maliyet drop drop takip edilir; satın alma siparişleri drop'a bağlıdır.
- Ek masraflar varsayılan olarak **kg'a göre** dağıtılır (kalem başına birim ağırlık).
- Eski/kayıt öncesi dönem yok: import MVA her zaman indirilebilir, maliyete girmez.
- Kâr MVA hariç gelir üzerinden; opsiyonel gelir vergisi oranıyla "vergi sonrası tahmini kâr".
- Ürün/varyant için elle girilen **tahmini maliyet**; gerçek maliyet yokken kullanılır, tahmini vs gerçek gösterilir.

## Temel kararlar

| Konu | Öneri |
|---|---|
| Para | `Decimal(12,2)` NOK; USD fiyatlar `Decimal(12,4)`; kur `Decimal(10,4)` |
| Maliyet yöntemi | **Ağırlıklı ortalama maliyet** (varyant bazında). Her stok girişinde ortalama güncellenir, satışta o anki ortalama `unit_cost` olarak satış satırına yazılır (sonradan düzenlenebilir). |
| Landed cost dağıtımı | Shipment, gümrük, diğer masraflar kalemlere **USD değer oranına göre** dağıtılır (sipariş bazında "adet oranı" seçeneği de olacak). |
| Import MVA | Sipariş tarihi MVA kayıt tarihinden (01.07.2026) **sonraysa** maliyete girmez, indirilebilir MVA olarak ayrı tutulur. **Önceyse** landed cost'a eklenir. |
| Satış MVA | Satış tarihi ≥ kayıt tarihi → fiyatlar MVA dahil kabul edilir, net gelir = brüt / 1,25. Öncesi → MVA'sız, net = brüt. |
| Kâr | net gelir (MVA hariç) − ödeme ücreti − maliyet − ödenen kargo (+ müşteriden alınan kargo) |
| Multi-tenant | Her tabloda `company_id`, Supabase RLS: kullanıcı yalnızca üyesi olduğu şirketin satırlarını görür. Roller: owner / admin / staff. |
| Auth | Supabase Auth; `profiles.id = auth.users.id` |
| Şifreleme | Entegrasyon anahtarları AES-256-GCM ile şifrelenip DB'de saklanır, anahtar `ENCRYPTION_KEY` env'de. |
| Düzenlenebilirlik | Otomatik hesaplanan alanlarda `*_overridden` bayrağı: elle değiştirilen alan yeniden hesaplamada ezilmez. Tüm değişiklikler `audit_logs`'a. |

## Veritabanı şeması (Prisma modelleri)

```
Company            id, name, org_nr, currency(NOK), mva_registered_from(date),
                   default_usd_nok(Decimal), low_stock_default(int), created_at
Profile            id(=auth uid), email, full_name
Membership         id, company_id, profile_id, role(OWNER|ADMIN|STAFF)   [unique company+profile]

Drop               id, company_id, name, season, starts_at, ends_at
Product            id, company_id, drop_id?, name, category, description, archived
Variant            id, company_id, product_id, sku[unique per company], size, color,
                   sale_price_nok, low_stock_threshold?, stock_qty(int, cache),
                   avg_cost_nok(Decimal, cache), shopify_variant_id?, shopify_inventory_item_id?

Supplier           id, company_id, name, platform(ALIBABA|OTHER), contact, notes
PurchaseOrder      id, company_id, supplier_id?, type(SAMPLE|BULK),
                   status(DRAFT|ORDERED|SHIPPED|RECEIVED|CANCELLED),
                   order_date, received_at?, usd_nok_rate,
                   shipping_nok, customs_nok, import_mva_nok, other_costs_nok,
                   allocation(BY_VALUE|BY_QTY), import_mva_deductible(bool, otomatik), notes
PurchaseItem       id, company_id, purchase_order_id, variant_id?, description,
                   quantity, unit_price_usd, landed_unit_cost_nok(hesap),
                   landed_overridden(bool)

StockMovement      id, company_id, variant_id, qty_delta(int),
                   type(PURCHASE_RECEIPT|SALE|RETURN|ADJUSTMENT|SAMPLE),
                   unit_cost_nok, reason?, purchase_item_id?, sale_item_id?,
                   created_by?, created_at

Sale               id, company_id, channel(SHOPIFY|VIPPS|POPUP|INVOICE|MANUAL),
                   external_id?[unique per company+channel], order_number?,
                   sold_at, status(OPEN|PAID|REFUNDED|PARTIALLY_REFUNDED|CANCELLED),
                   mva_applicable(bool, otomatik), customer_name?,
                   shipping_charged_nok, shipping_paid_nok(Profrakt'tan toplanan),
                   payment_fee_nok, gross_total_nok, net_revenue_nok, mva_nok,
                   cost_total_nok, profit_nok, margin_pct, overrides(json), raw(json)
SaleItem           id, company_id, sale_id, variant_id?, sku_snapshot, quantity,
                   list_price_nok, discount_nok, discount_pct, gross_nok, net_nok,
                   unit_cost_nok, profit_nok, overrides(json)

ShippingCost       id, company_id, provider(PROFRAKT), invoice_no, invoice_date,   [modül 5]
                   tracking_no?, order_ref?, amount_nok, sale_id?, matched(AUTO|MANUAL|NONE)

Integration        id, company_id, provider(SHOPIFY|VIPPS|PROFRAKT),
                   config_encrypted(text), webhook_secret_encrypted?, active, last_sync_at
WebhookEvent       id, company_id, provider, external_id[unique], topic, payload(json),
                   processed_at?, error?
AuditLog           id, company_id, profile_id?, entity, entity_id, action(CREATE|UPDATE|DELETE),
                   before(json), after(json), source(USER|SHOPIFY|VIPPS|SYSTEM), created_at
```

Notlar:
- `stock_qty` ve `avg_cost_nok` cache'tir, gerçek kaynak `StockMovement`. Tek transaction içinde güncellenir.
- Shopify iade (`refunds/create`) → RETURN hareketi, stok artar.
- MVA termin özeti (modül 6) satış + import MVA'dan sorgu ile üretilir, ayrı tablo yok.

## Klasör yapısı

```
stock/
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ supabase/
│  └─ rls.sql                  # RLS politikaları + helper fonksiyonlar
├─ src/
│  ├─ app/
│  │  ├─ (auth)/login/
│  │  ├─ (app)/
│  │  │  ├─ layout.tsx         # sidebar + mobil menü
│  │  │  ├─ dashboard/
│  │  │  ├─ products/          # liste, [id], new
│  │  │  ├─ purchases/         # liste, [id], new
│  │  │  ├─ stock/             # stok listesi, düzeltme, hareketler
│  │  │  ├─ sales/             # (sonraki sürüm: liste + elle giriş)
│  │  │  └─ settings/          # şirket, kullanıcılar, entegrasyonlar
│  │  └─ api/
│  │     ├─ webhooks/shopify/route.ts
│  │     └─ export/[report]/route.ts   # CSV / XLSX
│  ├─ modules/                 # iş mantığı, UI'dan bağımsız (test edilebilir)
│  │  ├─ products/
│  │  ├─ purchasing/landed-cost.ts
│  │  ├─ inventory/stock.ts
│  │  ├─ sales/calc.ts
│  │  ├─ mva/
│  │  ├─ integrations/shopify/
│  │  └─ dashboard/queries.ts
│  ├─ lib/
│  │  ├─ db.ts                 # Prisma client + tenant scope
│  │  ├─ supabase/             # server/client helpers
│  │  ├─ auth.ts               # oturum, aktif şirket, rol kontrolü
│  │  ├─ crypto.ts             # AES-GCM
│  │  ├─ audit.ts
│  │  └─ money.ts              # NOK formatı (nb-NO), Decimal yardımcıları
│  ├─ components/              # UI (shadcn/ui + Tailwind)
│  └─ i18n/
│     ├─ tr.json
│     └─ index.ts
├─ tests/                      # vitest: landed cost, stok, satış hesapları
├─ .env.example
└─ README.md
```

Teknoloji: Next.js 15 (App Router, Server Actions), TypeScript, Prisma, Supabase (Postgres + Auth), Tailwind + shadcn/ui, Zod, Vitest, `exceljs` (export).

## İlk sürüm sırası
1. İskelet: Next.js, Prisma şeması, Supabase auth, RLS, i18n, layout
2. Ürünler + varyantlar + drop
3. Satın alma + landed cost
4. Stok (hareketler, düzeltme, uyarı, değer)
5. Shopify (ürün eşleştirme, orders/create, refunds/create webhook)
6. Dashboard + CSV/Excel export

# EKIP Takip

EKIP için operasyon ve kârlılık takibi: ürünler, satın alma + landed cost, stok, Shopify satışları, dashboard.
Next.js 16 + TypeScript + Prisma 7 + Supabase (Postgres + Auth). Vercel'e deploy edilir.

## Kurulum

1. **Supabase projesi aç** (bölge: eu-north-1 Stockholm önerilir).
2. `.env.example` dosyasını `.env` olarak kopyala ve doldur:
   - `DATABASE_URL` (pooler, 6543) ve `DIRECT_URL` (5432): Project Settings → Database
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Project Settings → API
   - `CRON_SECRET`: Vercel Cron için rastgele uzun bir değer (Vipps günlük senkronu).
   - `ENCRYPTION_KEY`: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - `APP_URL`: uygulamanın açık adresi
3. Bağımlılıklar ve veritabanı:
   ```
   npm install
   npm run db:deploy
   ```
4. Supabase SQL Editor'da `supabase/rls.sql` dosyasını bir kez çalıştır.
5. Supabase → Authentication → URL Configuration: Site URL = `APP_URL`, Redirect URL = `APP_URL/auth/confirm`.
6. `npm run dev` → http://localhost:3000 → hesap oluştur → şirketi oluştur (MVA kayıt tarihi 01.07.2026).

Vercel: aynı env değişkenlerini Project Settings → Environment Variables'a ekle. Build komutu `npm run build` (Prisma client'ı da üretir).

## Shopify bağlantısı

1. Shopify'da uygulama oluştur (Dev Dashboard veya mağaza admininde custom app). Gereken izinler: `read_orders`, `read_products`, `read_inventory`.
2. Ayarlar → Shopify: mağaza domaini, access token (shpat_…) **veya** client id, ve API/client secret'ı gir. Anahtarlar şirket bazında AES-256-GCM ile şifreli saklanır.
3. **Ürünleri SKU ile eşleştir**: Shopify varyantları SKU'ya göre bağlanır. "Eksik ürünleri de oluştur" seçilirse olmayanlar eklenir.
4. **Webhook'ları kaydet**: `orders/create`, `orders/updated`, `orders/cancelled`, `refunds/create` → `APP_URL/api/webhooks/shopify`.
5. Ödeme ücreti için yüzde + sabit gir; her satışta tahmini ücret yazılır, satış sayfasından düzeltilebilir.

## Hesaplama kuralları

- **Landed cost (birim)** = (adet × USD fiyat × kur + satıra düşen shipment/gümrük/diğer) / adet. Ek masraflar varsayılan olarak **kg'a göre** dağıtılır (birim ağırlık × adet); ağırlık yoksa USD değerine göre. Satır bazında elle değer girilebilir.
- **Import MVA** indirilebilir, maliyete girmez; ayrı tutulur.
- **Maliyet yöntemi**: varyant bazında ağırlıklı ortalama. Varyant tek ürüne, ürün tek drop'a bağlı olduğu için maliyet drop drop oluşur.
- **Tahmini maliyet**: ürün (veya varyant) için elle girilir. Gerçek satın alma gelene kadar kâr hesabında bu kullanılır; satın alma ve dashboard'da tahmini vs gerçek gösterilir.
- **Satış**: fiyatlar MVA dahil. Satış tarihi ≥ MVA kayıt tarihi ise net gelir = brüt / 1,25.
  Kâr = net gelir (ürün + alınan kargo, MVA hariç) − maliyet − ödeme ücreti − ödenen kargo. Marj = kâr / net gelir.
- **Vergi sonrası tahmini kâr**: Ayarlar'da gelir vergisi oranı girilirse dashboard'da gösterilir.
- Otomatik hesaplanan her alan düzenlenebilir; elle değiştirilen alan yeniden hesaplamada korunur. Tüm değişiklikler `audit_logs` tablosuna yazılır.

## Güvenlik notu

Prisma, Supabase'e servis bağlantısıyla bağlanır (RLS'i atlar); bu yüzden uygulamadaki her sorgu `companyId` ile filtrelenir (`src/lib/auth.ts → getContext`). `supabase/rls.sql` politikaları Supabase REST/istemci erişimi için ikinci savunma hattıdır.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme sunucusu |
| `npm test` | Hesaplama testleri (landed cost, maliyet, satış, MVA) |
| `npm run typecheck` | TypeScript kontrolü |
| `npm run db:migrate` | Şema değişikliğinden yeni migration |
| `npm run db:deploy` | Migration'ları veritabanına uygula |

## Durum

İlk sürüm: ürünler/drop'lar, satın alma + landed cost, stok, Shopify, dashboard + Excel/CSV.
Sıradaki modüller: elle satış girişi (pop-up/fatura), Vipps MobilePay, Profrakt kargo faturası eşleştirme, iki aylık MVA termin özeti, kullanıcı daveti.

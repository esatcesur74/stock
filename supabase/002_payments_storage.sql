-- 002: payment_transactions RLS + ürün resimleri için Storage bucket

alter table payment_transactions enable row level security;
create policy payment_transactions_read on payment_transactions for select using (is_member(company_id));
create policy payment_transactions_write on payment_transactions for all using (has_role(company_id, 'STAFF')) with check (has_role(company_id, 'STAFF'));

-- Herkese açık okunabilen resim bucket'ı (5 MB sınırı, sadece resim)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg','image/png','image/webp','image/avif'])
on conflict (id) do nothing;

-- Yol biçimi: <company_id>/<product_id>/<dosya>. Sadece o şirketin üyeleri yazabilir/silebilir.
create policy product_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy product_images_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy product_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.is_member(((storage.foldername(name))[1])::uuid));

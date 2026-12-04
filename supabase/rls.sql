-- EKIP Takip — Row Level Security
-- `prisma migrate deploy` sonrasında Supabase SQL Editor'da bir kez çalıştır.
-- Not: Uygulama Prisma ile servis bağlantısı kullanır (RLS'i atlar) ve her sorguyu company_id ile filtreler.
-- Bu politikalar Supabase REST/istemci erişimi için ikinci savunma hattıdır.

create or replace function public.is_member(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m where m.company_id = cid and m.profile_id = auth.uid());
$$;

create or replace function public.has_role(cid uuid, min_role text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    where m.company_id = cid and m.profile_id = auth.uid()
      and (case m.role when 'OWNER' then 3 when 'ADMIN' then 2 else 1 end)
          >= (case min_role when 'OWNER' then 3 when 'ADMIN' then 2 else 1 end)
  );
$$;

alter table profiles enable row level security;
create policy profiles_self on profiles for all using (id = auth.uid()) with check (id = auth.uid());

alter table companies enable row level security;
create policy companies_read on companies for select using (is_member(id));
create policy companies_owner on companies for update using (has_role(id, 'OWNER'));

alter table memberships enable row level security;
create policy memberships_read on memberships for select using (is_member(company_id));
create policy memberships_owner on memberships for all using (has_role(company_id, 'OWNER')) with check (has_role(company_id, 'OWNER'));

-- company_id taşıyan tüm iş tabloları: üyeler okur, staff+ yazar
do $$
declare t text;
begin
  foreach t in array array[
    'drops','products','variants','suppliers','purchase_orders','purchase_items',
    'stock_movements','sales','sale_items','shipping_costs','audit_logs','webhook_events'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (is_member(company_id))', t || '_read', t);
    execute format('create policy %I on %I for insert with check (has_role(company_id, ''STAFF''))', t || '_insert', t);
    execute format('create policy %I on %I for update using (has_role(company_id, ''STAFF''))', t || '_update', t);
    execute format('create policy %I on %I for delete using (has_role(company_id, ''ADMIN''))', t || '_delete', t);
  end loop;
end $$;

-- Entegrasyon anahtarları (şifreli olsa da) sadece admin+
alter table integrations enable row level security;
create policy integrations_admin on integrations for all using (has_role(company_id, 'ADMIN')) with check (has_role(company_id, 'ADMIN'));

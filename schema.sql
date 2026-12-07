-- «Ёлка желаний»: база в Supabase. Выполните один раз: Supabase → SQL Editor → New query → вставить → Run.

create table if not exists public.docs (
  path       text primary key,
  col        text not null,
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists docs_col_idx on public.docs (col);
alter table public.docs replica identity full;

-- Администраторы фонда: добавьте свой ID (виден на сайте в меню аккаунта) — см. README
create table if not exists public.admins (uid uuid primary key);
alter table public.admins enable row level security;
drop policy if exists admins_self on public.admins;
create policy admins_self on public.admins for select using (uid = auth.uid());

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists(select 1 from public.admins where uid = auth.uid()) $$;

-- Правила доступа (как в версии на Claude)
alter table public.docs enable row level security;

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select using (
  col in ('wishes','letters','thanks','scans','settings','partners','approved','coorgs','crew','teams','team','media','press','orgcontacts')
  or (col in ('donors','partnerApps','orgs','couriers','mediaApps') and id = auth.uid()::text)
  or public.is_admin()
);

drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert with check (
  path = col || '/' || id and (
    (col in ('wishes','letters','thanks') and auth.uid() is not null)
    or (col in ('donors','partnerApps','orgs','couriers','scans','mediaApps','orgcontacts') and id = auth.uid()::text)
    or public.is_admin()
  )
);

drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update using (
  (col in ('wishes','letters','thanks') and auth.uid() is not null)
  or (col in ('donors','partnerApps','orgs','couriers','scans','mediaApps','orgcontacts') and id = auth.uid()::text)
  or public.is_admin()
) with check (path = col || '/' || id);

drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete using (
  (col in ('wishes','letters','thanks') and auth.uid() is not null)
  or (col in ('donors','partnerApps','orgs','couriers','scans','mediaApps','orgcontacts') and id = auth.uid()::text)
  or public.is_admin()
);

-- Частичное обновление документа (как update в Firestore): правила доступа действуют
create or replace function public.doc_update(p text, patch jsonb) returns void
language sql security invoker set search_path = public as
$$ update public.docs set data = data || patch, updated_at = now() where path = p $$;

-- Обновления в реальном времени
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

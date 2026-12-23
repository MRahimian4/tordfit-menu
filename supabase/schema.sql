-- ═══════════════════════════════════════════════════════════════════════════
-- Tord Fit | Supabase Postgres Schema & Row Level Security (RLS)
-- Run this once in Supabase SQL Editor.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Live Menu Dataset (single canonical document id = 'main')
create table if not exists public.tordfit_menu (
  id text primary key,
  dataset jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.tordfit_menu enable row level security;

-- Public QR menu visitors can ONLY read the menu
drop policy if exists "public_read_menu" on public.tordfit_menu;
create policy "public_read_menu"
  on public.tordfit_menu
  for select
  using (true);

-- NO direct client INSERT/UPDATE/DELETE policies!
-- All mutations go strictly through Vercel Serverless API using SUPABASE_SERVICE_ROLE_KEY
-- after server-side JWT + role verification.

-- 2. Admin & Super Admin Role Directory
create table if not exists public.tordfit_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  email text not null unique,
  display_name text not null default '',
  role text not null check (role in ('super_admin', 'admin')) default 'admin',
  active boolean not null default true,
  last_login_at timestamptz,
  last_login_ip text,
  permissions jsonb not null default '{"items":true,"categories":true,"vendor":true,"reviews_sync":true,"reviews_delete":true,"change_password":true}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Safe idempotent migration for existing deployments
alter table public.tordfit_admins add column if not exists last_login_at timestamptz;
alter table public.tordfit_admins add column if not exists last_login_ip text;
alter table public.tordfit_admins add column if not exists permissions jsonb not null default '{"items":true,"categories":true,"vendor":true,"reviews_sync":true,"reviews_delete":true,"change_password":true}'::jsonb;

alter table public.tordfit_admins enable row level security;
-- Zero anon/authenticated client policies: strictly server-side access via service_role.

-- 3. Security Audit Log
create table if not exists public.tordfit_audit_log (
  id bigserial primary key,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_username text,
  actor_role text,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_tordfit_audit_created_at
  on public.tordfit_audit_log (created_at desc);

alter table public.tordfit_audit_log enable row level security;
-- Zero anon/authenticated client policies: strictly server-side access via service_role.

-- 4. Public Storage Bucket for Uploaded Food/Brand Images
insert into storage.buckets (id, name, public)
values ('tordfit-images', 'tordfit-images', true)
on conflict (id) do nothing;

drop policy if exists "public_read_tordfit_images" on storage.objects;
create policy "public_read_tordfit_images"
  on storage.objects
  for select
  using (bucket_id = 'tordfit-images');

-- 5. Daily Menu Visit Statistics (Super Admin only; no PII)
create table if not exists public.tordfit_menu_visits (
  visit_date date primary key,
  views integer not null default 0,
  mobile_views integer not null default 0,
  desktop_views integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.tordfit_menu_visits enable row level security;
-- Zero anon/authenticated client policies: strictly server-side access via service_role.

create or replace function public.increment_menu_visit(p_date date, p_device text default 'mobile')
returns void
language plpgsql
security definer
as $$
begin
  insert into public.tordfit_menu_visits (visit_date, views, mobile_views, desktop_views, updated_at)
  values (
    p_date,
    1,
    case when p_device = 'mobile' then 1 else 0 end,
    case when p_device = 'desktop' then 1 else 0 end,
    now()
  )
  on conflict (visit_date) do update set
    views = public.tordfit_menu_visits.views + 1,
    mobile_views = public.tordfit_menu_visits.mobile_views + case when p_device = 'mobile' then 1 else 0 end,
    desktop_views = public.tordfit_menu_visits.desktop_views + case when p_device = 'desktop' then 1 else 0 end,
    updated_at = now();
end;
$$;

-- 6. Explicit Grants (required when automatic API grants are disabled)
grant usage on schema public to anon, authenticated, service_role;
grant select on public.tordfit_menu to anon, authenticated;
grant all on public.tordfit_menu, public.tordfit_admins, public.tordfit_audit_log, public.tordfit_menu_visits to service_role;
grant usage, select on sequence public.tordfit_audit_log_id_seq to service_role;
grant execute on function public.increment_menu_visit(date, text) to service_role;
-- Uploads are executed strictly via Vercel /api/admin/upload-image (service_role)
-- after verifying admin JWT and validating image magic bytes.

-- Roles and the Read / Add / Update / Delete flag for each screen.
-- Only this catalog lives here: role names and page flags. No leads, recipients, subjects, or message content.
-- Row-level security has no policies, so only the license Edge Function (service role) and the SQL editor can use the tables.
--
-- Safe to run more than once. The four built-in roles are inserted if they are missing.
-- Owner, Admin, and Organization start with every page except Pricing and Roles (Owner has those too).
-- User starts without Users, Pricing, and Roles.

create table if not exists public.access_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  system_key text unique,
  created_at timestamptz not null default now(),
  constraint access_roles_system_key_check check (
    system_key is null or system_key in ('owner', 'admin', 'organization', 'user')
  )
);

create table if not exists public.access_role_permissions (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references public.access_roles(id) on delete cascade,
  page text not null,
  can_read boolean not null,
  can_add boolean not null,
  can_update boolean not null,
  can_delete boolean not null,
  unique (role_id, page)
);

create table if not exists public.user_access_roles (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null unique references public.license_keys(id) on delete cascade,
  access_role_id uuid not null references public.access_roles(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.access_roles enable row level security;
alter table public.access_role_permissions enable row level security;
alter table public.user_access_roles enable row level security;
revoke all on public.access_roles, public.access_role_permissions, public.user_access_roles from anon, authenticated;

insert into public.access_roles (id, name, system_key)
values
  ('11111111-1111-4111-8111-111111111111', 'Owner', 'owner'),
  ('44444444-4444-4444-8444-444444444444', 'Admin', 'admin'),
  ('22222222-2222-4222-8222-222222222222', 'Organization', 'organization'),
  ('33333333-3333-4333-8333-333333333333', 'User', 'user')
on conflict (system_key) do nothing;

insert into public.access_role_permissions (role_id, page, can_read, can_add, can_update, can_delete)
select r.id,
  p.page,
  case
    when r.system_key = 'owner' then true
    when r.system_key in ('admin', 'organization') and p.page in ('Pricing', 'Roles') then false
    when r.system_key = 'user' and p.page in ('Pricing', 'Roles', 'Users') then false
    else true
  end,
  case
    when r.system_key = 'owner' then true
    when r.system_key in ('admin', 'organization') and p.page in ('Pricing', 'Roles') then false
    when r.system_key = 'user' and p.page in ('Pricing', 'Roles', 'Users', 'Profile', 'Preferences', 'License') then false
    else true
  end,
  case
    when r.system_key = 'owner' then true
    when r.system_key in ('admin', 'organization') and p.page in ('Pricing', 'Roles') then false
    when r.system_key = 'user' and p.page in ('Pricing', 'Roles', 'Users') then false
    else true
  end,
  case
    when r.system_key = 'owner' then true
    when r.system_key in ('admin', 'organization') and p.page in ('Pricing', 'Roles') then false
    when r.system_key = 'user' and p.page in ('Pricing', 'Roles', 'Users', 'Profile', 'Preferences', 'License') then false
    else true
  end
from public.access_roles r
cross join (
  values
    ('Dashboard'), ('Pipeline'), ('Crawler'), ('New Search'), ('Niche Library'), ('Zillow Scraper'),
    ('Email Filtering'), ('Email Validation'), ('Email Spam Check'), ('Email Templates'),
    ('Email Sending'), ('Email Tracking'), ('LeadsGhr Scraper'),
    ('Leads'), ('Runs'), ('Profiles'), ('Exports'), ('Compliance'),
    ('Profile'), ('Preferences'), ('License'), ('Users'), ('Pricing'), ('Roles')
) as p(page)
where r.system_key is not null
on conflict (role_id, page) do nothing;

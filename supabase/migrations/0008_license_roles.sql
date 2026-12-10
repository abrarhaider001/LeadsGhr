-- License roles: each key is either admin or user (AGENTS.md, "License keys").
-- Admins can create other users from the desktop app; users get the same products without the Users page.
-- Email was already required on every key; this migration keeps that and adds the role.
--
-- Safe to run more than once. Owner commands:
--   select public.create_license_key('Ali Khan', 'ali@example.com', '2026-12-31', 'user');
--   select public.create_license_key('Admin Name', 'admin@example.com', '2026-12-31', 'admin');
--   update public.license_keys set role = 'admin' where lower(email) = 'you@example.com';  -- promote an existing key
--   select * from public.license_overview;

alter table public.license_keys
  add column if not exists role text;

update public.license_keys set role = 'user' where role is null or role not in ('admin', 'user');

alter table public.license_keys
  alter column role set default 'user',
  alter column role set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'license_keys_role_check' and conrelid = 'public.license_keys'::regclass
  ) then
    alter table public.license_keys
      add constraint license_keys_role_check check (role in ('admin', 'user'));
  end if;
end $$;

-- Replace the 3-argument creator with a 4-argument one (role defaults to user).
drop function if exists public.create_license_key(text, text, timestamptz);

create or replace function public.create_license_key(
  p_name text,
  p_email text,
  p_expires_at timestamptz,
  p_role text default 'user'
) returns text
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?';
  digest bytea;
  new_key text;
  chosen_role text := lower(trim(coalesce(p_role, 'user')));
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the person''s name'; end if;
  if coalesce(trim(p_email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if p_expires_at is null or p_expires_at <= now() then raise exception 'Choose an expiry date in the future'; end if;
  if chosen_role not in ('admin', 'user') then raise exception 'Role must be admin or user'; end if;
  loop
    digest := sha256(convert_to(trim(p_name) || '|' || lower(trim(p_email)) || '|' || clock_timestamp()::text || '|' || gen_random_uuid()::text, 'UTF8'));
    new_key := '';
    for i in 0..31 loop
      new_key := new_key || substr(alphabet, get_byte(digest, i) % 64 + 1, 1);
    end loop;
    exit when new_key ~ '[A-Z]' and new_key ~ '[a-z]' and new_key ~ '[2-9]' and new_key ~ '[!@#$%&*?]'
      and not exists (select 1 from public.license_keys where license_key = new_key);
  end loop;
  insert into public.license_keys (license_key, name, email, expires_at, role)
  values (new_key, trim(p_name), lower(trim(p_email)), p_expires_at, chosen_role);
  return new_key;
end $$;

-- DROP + CREATE: CREATE OR REPLACE cannot insert a column before license_key (Postgres treats that as a rename).
drop view if exists public.license_overview;
create view public.license_overview with (security_invoker = true) as
select k.name, k.email, k.role, k.license_key, k.expires_at, k.revoked_at, k.created_at,
       coalesce(string_agg(a.product || ' (' || to_char(a.activated_at, 'YYYY-MM-DD') || ')', ', ' order by a.product), 'not used yet') as used_on
from public.license_keys k left join public.license_activations a on a.license_id = k.id
group by k.id order by k.created_at desc;

revoke all on function public.create_license_key(text, text, timestamptz, text) from public, anon, authenticated;
revoke all on public.license_overview from anon, authenticated;
grant execute on function public.create_license_key(text, text, timestamptz, text) to service_role;

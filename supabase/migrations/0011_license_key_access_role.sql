-- One role on each license key: the access role chosen when the key is created.
-- license_keys.role (admin or user) and user_access_roles are copied onto access_role_id, then removed.
-- The role id is part of the material that generates the key.
-- Safe to run more than once.
--
--   select public.create_license_key('Ali Khan', 'ali@example.com', '2026-12-31', '33333333-3333-4333-8333-333333333333');
--   select * from public.license_overview;

alter table public.license_keys
  add column if not exists access_role_id uuid references public.access_roles(id);

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'user_access_roles'
  ) then
    update public.license_keys k
    set access_role_id = u.access_role_id
    from public.user_access_roles u
    where u.license_id = k.id
      and k.access_role_id is null;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'license_keys' and column_name = 'role'
  ) then
    update public.license_keys
    set access_role_id = case
      when role = 'admin' then '44444444-4444-4444-8444-444444444444'::uuid
      else '33333333-3333-4333-8333-333333333333'::uuid
    end
    where access_role_id is null;
  end if;
end $$;

alter table public.license_keys
  alter column access_role_id set not null;

-- The overview view selects license_keys.role, so it has to go before that column.
drop view if exists public.license_overview;

alter table public.license_keys drop constraint if exists license_keys_role_check;
alter table public.license_keys drop column if exists role;

drop table if exists public.user_access_roles;

drop function if exists public.create_license_key(text, text, timestamptz, text);
drop function if exists public.create_license_key(text, text, timestamptz);

create or replace function public.create_license_key(
  p_name text,
  p_email text,
  p_expires_at timestamptz,
  p_access_role_id uuid
) returns text
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?';
  digest bytea;
  new_key text;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the person''s name'; end if;
  if coalesce(trim(p_email), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if p_expires_at is null or p_expires_at <= now() then raise exception 'Choose an expiry date in the future'; end if;
  if p_access_role_id is null or not exists (select 1 from public.access_roles where id = p_access_role_id) then
    raise exception 'Choose a role from the list';
  end if;
  loop
    digest := sha256(convert_to(
      trim(p_name) || '|' || lower(trim(p_email)) || '|' || p_access_role_id::text || '|' || clock_timestamp()::text || '|' || gen_random_uuid()::text,
      'UTF8'
    ));
    new_key := '';
    for i in 0..31 loop
      new_key := new_key || substr(alphabet, get_byte(digest, i) % 64 + 1, 1);
    end loop;
    exit when new_key ~ '[A-Z]' and new_key ~ '[a-z]' and new_key ~ '[2-9]' and new_key ~ '[!@#$%&*?]'
      and not exists (select 1 from public.license_keys where license_key = new_key);
  end loop;
  insert into public.license_keys (license_key, name, email, expires_at, access_role_id)
  values (new_key, trim(p_name), lower(trim(p_email)), p_expires_at, p_access_role_id);
  return new_key;
end $$;

create view public.license_overview with (security_invoker = true) as
select k.name,
       k.email,
       ar.name as role,
       k.license_key,
       k.expires_at,
       k.revoked_at,
       k.created_at,
       coalesce(string_agg(a.product || ' (' || to_char(a.activated_at, 'YYYY-MM-DD') || ')', ', ' order by a.product), 'not used yet') as used_on
from public.license_keys k
join public.access_roles ar on ar.id = k.access_role_id
left join public.license_activations a on a.license_id = k.id
group by k.id, ar.name
order by k.created_at desc;

revoke all on function public.create_license_key(text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on public.license_overview from anon, authenticated;
grant execute on function public.create_license_key(text, text, timestamptz, uuid) to service_role;

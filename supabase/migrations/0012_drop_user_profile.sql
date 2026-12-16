-- The sign-up profile is not used. Name, email, and the one role live on license_keys.
-- user_profile (display name, plan, preferences, tied to auth.users) was the old accounts design.
-- Safe to run more than once.

drop table if exists public.user_profile cascade;

create index if not exists license_keys_access_role_id_idx
  on public.license_keys (access_role_id);

create unique index if not exists access_roles_name_lower_key
  on public.access_roles (lower(name));

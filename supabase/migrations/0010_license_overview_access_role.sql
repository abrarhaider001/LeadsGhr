-- license_keys.role stays admin or user when this file runs on the older schema.
-- The role chosen on Settings → Users is user_access_roles.access_role_id.
-- This view shows that name beside the license class.
--
-- 0011 removes user_access_roles and license_keys.role, then builds the current view.
-- That change was applied by hand before this version was recorded, so a later deploy
-- still tries to run this file. When those objects are already gone, leave the current
-- view alone. 0011 recreates it.
-- Safe to run more than once.

do $guard$
begin
  if to_regclass('public.user_access_roles') is null
     or not exists (
       select 1
       from information_schema.columns
       where table_schema = 'public'
         and table_name = 'license_keys'
         and column_name = 'role'
     )
  then
    return;
  end if;

  execute 'drop view if exists public.license_overview';
  execute $view$
    create view public.license_overview with (security_invoker = true) as
    select k.name,
           k.email,
           k.role,
           coalesce(ar.name, case when k.role = 'admin' then 'Admin' else 'User' end) as access_role,
           k.license_key,
           k.expires_at,
           k.revoked_at,
           k.created_at,
           coalesce(string_agg(a.product || ' (' || to_char(a.activated_at, 'YYYY-MM-DD') || ')', ', ' order by a.product), 'not used yet') as used_on
    from public.license_keys k
    left join public.license_activations a on a.license_id = k.id
    left join public.user_access_roles u on u.license_id = k.id
    left join public.access_roles ar on ar.id = u.access_role_id
    group by k.id, ar.name
    order by k.created_at desc
  $view$;
  execute 'revoke all on public.license_overview from anon, authenticated';
end
$guard$;

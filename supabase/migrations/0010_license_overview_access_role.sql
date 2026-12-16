-- license_keys.role stays admin or user. That column is the license class:
-- Owner, Admin, and Organization are admin (they can manage users). Every other role, including a custom one, is user.
-- The role chosen on Settings → Users is user_access_roles.access_role_id. This view shows that name beside the license class.
-- Safe to run more than once.

drop view if exists public.license_overview;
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
order by k.created_at desc;

revoke all on public.license_overview from anon, authenticated;

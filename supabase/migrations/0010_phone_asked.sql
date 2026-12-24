-- Ticking a reminder in the app completes it on the phone. Remembering which ones the phone was asked to finish keeps the
-- phone's next list, now without them, from ticking one again that was opened again in the app since.
alter table private.phone_seen add column asked boolean not null default false;

create or replace function public.phone_seen(owner uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seen', coalesce((select jsonb_object_agg(coll, rows) from (
      select coll, jsonb_object_agg(id, jsonb_build_object('mark', mark, 'gone', gone, 'asked', asked)) as rows from private.phone_seen where user_id = owner group by coll) s), '{}'),
    'today', (now() at time zone coalesce((select tz from public.push_subs where user_id = owner order by seen_at desc limit 1), 'America/New_York'))::date) $$;
create function public.phone_asked(owner uuid, ids text[]) returns void language sql security definer set search_path = '' as $$
  update private.phone_seen set asked = (id = any(ids)) where user_id = owner and coll = 'items' and asked is distinct from (id = any(ids)) $$;

revoke all on function public.phone_seen(uuid), public.phone_asked(uuid,text[]) from public, anon, authenticated;
grant execute on function public.phone_seen(uuid), public.phone_asked(uuid,text[]) to service_role;

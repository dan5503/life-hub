-- A private calendar feed, and the workout routine as a kind of saved thing.
alter table public.docs drop constraint docs_coll_check;
alter table public.docs add constraint docs_coll_check check (coll in ('items','notes','workouts','calm','care','days','routine'));

insert into private.config values ('feed_token', encode(extensions.gen_random_bytes(24), 'hex')), ('tz', 'UTC');

create function public.hub_set_tz(zone text) returns void language plpgsql security definer set search_path = '' as $$
begin perform now() at time zone zone; update private.config set value = zone where key = 'tz'; end $$;

create function public.hub_feed(token text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tz', coalesce((select tz from public.push_subs order by seen_at desc limit 1), (select value from private.config where key = 'tz')),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', data->>'title', 'date', data->>'date', 'time', data->>'time', 'kind', data->>'kind', 'repeat', data->>'repeat', 'updated_at', updated_at) order by data->>'date')
      from public.docs where coll = 'items' and data->>'done' is distinct from 'true' and private.safe_date(data->>'date') is not null), '[]'))
  where token = (select value from private.config where key = 'feed_token')
$$;
revoke all on function public.hub_set_tz(text), public.hub_feed(text) from public, anon, authenticated;
grant execute on function public.hub_set_tz(text), public.hub_feed(text) to service_role;

-- Appointments marked as sessions: a neutral alert an hour before, another an hour after the start,
-- and a neutral name in the calendar feed.
drop function private.due(timestamptz);
create function private.due(at timestamptz default now())
returns table (user_id uuid, item_id text, title text, clock text, day date, fire_at timestamptz, go text)
language sql stable set search_path = '' as $$
  with zone as (
    select distinct on (s.user_id) s.user_id, s.tz from public.push_subs s order by s.user_id, s.seen_at desc
  ), item as (
    select d.user_id, d.id, d.updated_at, z.tz,
      coalesce(d.data->>'title','') as title,
      private.safe_date(d.data->>'date') as start,
      case when d.data->>'time' ~ '^([01]\d|2[0-3]):[0-5]\d$' then d.data->>'time' end as clock,
      coalesce(d.data->>'repeat','') as rep,
      coalesce(d.data->>'alert','') as alert,
      d.data->>'kind' as kind,
      d.data->>'session' is not distinct from 'true' as session,
      d.data->>'done' is not distinct from 'true' as done,
      private.safe_date(d.data->>'doneDay') as done_day
    from public.docs d join zone z on z.user_id = d.user_id
    where d.coll = 'items' and d.data->>'alert' is distinct from 'off'
  ), hit as (
    select i.*, o.day from item i
    cross join lateral (select (at at time zone i.tz)::date + n as day from generate_series(-1, 1) n) o
    where not i.done and i.start is not null and o.day >= i.start and case i.rep
      when 'daily' then true
      when 'weekly' then (o.day - i.start) % 7 = 0
      when 'monthly' then extract(day from o.day) = least(extract(day from i.start), extract(day from date_trunc('month', o.day::timestamp) + interval '1 month - 1 day'))
      when 'yearly' then extract(month from o.day) = extract(month from i.start)
        and extract(day from o.day) = least(extract(day from i.start), extract(day from date_trunc('month', o.day::timestamp) + interval '1 month - 1 day'))
      else o.day = i.start end
  ), timed as (
    select h.user_id, h.id, h.updated_at, h.clock, h.day,
      -- These show on a lock screen, so an appointment never says what it is.
      case when h.session then 'Appointment' else h.title end as title,
      ((h.day + coalesce(h.clock, '09:00')::time) at time zone h.tz) - make_interval(mins => case
        when h.alert = '1440' then 1440
        when h.clock is null then 0
        when h.alert ~ '^\d{1,4}$' then h.alert::int
        when h.session then 60
        when h.kind = 'event' then 30 else 0 end) as fire_at,
      case when h.session then 'prep' end as go
    from hit h
    union all
    -- An hour after an appointment starts, even if it has been ticked off by then.
    select distinct i.user_id, i.id || '#after', i.updated_at, null, a.day, 'Anything you want to keep from today?',
      ((a.day + i.clock::time) at time zone i.tz) + interval '1 hour', 'keep-' || a.day
    from item i cross join lateral (
      select h.day from hit h where h.user_id = i.user_id and h.id = i.id union select i.done_day where i.done_day is not null) a
    where i.session and i.clock is not null
  )
  select t.user_id, t.id, t.title, t.clock, t.day, t.fire_at, t.go from timed t
  where t.fire_at <= at and t.fire_at > at - interval '2 hours'
    and t.fire_at > t.updated_at - interval '1 minute' -- added or changed after its moment: too late to alert
    and not exists (select 1 from private.sent s where s.user_id = t.user_id and s.item_id = t.id and s.fire_at = t.fire_at)
$$;

create or replace function public.hub_feed(token text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tz', coalesce((select tz from public.push_subs order by seen_at desc limit 1), (select value from private.config where key = 'tz')),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', case when data->>'session' = 'true' then 'Appointment' else data->>'title' end, 'date', data->>'date', 'time', data->>'time', 'kind', data->>'kind', 'repeat', data->>'repeat', 'updated_at', updated_at) order by data->>'date')
      from public.docs where coll = 'items' and data->>'done' is distinct from 'true' and private.safe_date(data->>'date') is not null), '[]'))
  where token = (select value from private.config where key = 'feed_token')
$$;

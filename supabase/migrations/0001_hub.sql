-- Life Hub database. One owner; every table is closed to everyone else.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Everything a person saves: tasks, notes, workouts and so on, one row per thing.
create table public.docs (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  coll text not null check (coll in ('items','notes','workouts','calm','care','days')),
  id text not null check (length(id) between 1 and 200),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, coll, id)
);

-- Phones, tablets and computers that asked for alerts.
create table public.push_subs (
  endpoint text primary key check (endpoint like 'https://%'),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  p256dh text not null,
  auth text not null,
  tz text not null,
  seen_at timestamptz not null default now()
);
create index push_subs_user on public.push_subs (user_id, seen_at desc);

alter table public.docs enable row level security;
alter table public.push_subs enable row level security;
create policy own_docs on public.docs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_subs on public.push_subs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.docs, public.push_subs from anon, authenticated;
grant select, insert, update, delete on public.docs, public.push_subs to authenticated;
grant all on public.docs, public.push_subs to service_role;

create function private.touch_doc() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger touch before insert or update on public.docs for each row execute function private.touch_doc();

-- A time zone nobody can read would stop every alert, so refuse it here.
create function private.touch_sub() returns trigger language plpgsql set search_path = '' as $$
begin perform now() at time zone new.tz; new.seen_at := now(); return new; end $$;
create trigger touch before insert or update on public.push_subs for each row execute function private.touch_sub();

create table private.config (key text primary key, value text not null);
create table private.setup_codes (hash text primary key, expires_at timestamptz not null);
create table private.sent (user_id uuid, item_id text, fire_at timestamptz, primary key (user_id, item_id, fire_at));
insert into private.config values ('cron_secret', encode(extensions.gen_random_bytes(32), 'hex'));

-- Sign-up is closed. The one account can only be made with a live setup code.
create function private.only_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users) or not exists (
    select 1 from private.setup_codes where expires_at > now()
      and hash = encode(extensions.digest(coalesce(new.raw_user_meta_data->>'setup_code',''), 'sha256'), 'hex')) then
    raise exception 'This hub is private';
  end if;
  new.raw_user_meta_data := new.raw_user_meta_data - 'setup_code';
  return new;
end $$;
create trigger only_owner before insert on auth.users for each row execute function private.only_owner();

create function private.safe_date(t text) returns date language plpgsql stable set search_path = '' as $$
begin
  if t ~ '^\d{4}-\d\d-\d\d$' then return t::date; end if;
  return null;
exception when others then return null;
end $$;

-- Alerts that should have gone out in the last two hours and have not.
-- alert: '' usual (tasks on time, events 30 minutes before), 'off', or minutes before.
-- Things with no time alert at 9 AM. Repeating things alert each time, ticked or not.
create function private.due(at timestamptz default now())
returns table (user_id uuid, item_id text, title text, clock text, day date, fire_at timestamptz)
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
      d.data->>'kind' as kind
    from public.docs d join zone z on z.user_id = d.user_id
    where d.coll = 'items' and d.data->>'done' is distinct from 'true' and d.data->>'alert' is distinct from 'off'
  ), hit as (
    select i.*, o.day from item i
    cross join lateral (select (at at time zone i.tz)::date + n as day from generate_series(-1, 1) n) o
    where i.start is not null and o.day >= i.start and case i.rep
      when 'daily' then true
      when 'weekly' then (o.day - i.start) % 7 = 0
      when 'monthly' then extract(day from o.day) = least(extract(day from i.start), extract(day from date_trunc('month', o.day::timestamp) + interval '1 month - 1 day'))
      when 'yearly' then extract(month from o.day) = extract(month from i.start)
        and extract(day from o.day) = least(extract(day from i.start), extract(day from date_trunc('month', o.day::timestamp) + interval '1 month - 1 day'))
      else o.day = i.start end
  ), timed as (
    select h.*, ((h.day + coalesce(h.clock, '09:00')::time) at time zone h.tz) - make_interval(mins => case
      when h.alert = '1440' then 1440
      when h.clock is null then 0
      when h.alert ~ '^\d{1,4}$' then h.alert::int
      when h.kind = 'event' then 30 else 0 end) as fire_at
    from hit h
  )
  select t.user_id, t.id, t.title, t.clock, t.day, t.fire_at from timed t
  where t.fire_at <= at and t.fire_at > at - interval '2 hours'
    and t.fire_at > t.updated_at - interval '1 minute' -- added or changed after its moment: too late to alert
    and not exists (select 1 from private.sent s where s.user_id = t.user_id and s.item_id = t.id and s.fire_at = t.fire_at)
$$;

create function private.tick() returns void language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from private.due()) then
    perform net.http_post(
      url := (select value from private.config where key = 'function_url'),
      headers := jsonb_build_object('Content-Type','application/json','x-hub-secret',(select value from private.config where key = 'cron_secret')),
      body := '{"action":"send"}'::jsonb, timeout_milliseconds := 20000);
  end if;
end $$;

-- Doors for the hub function only (service_role). Closed to the app and the public.
create function public.hub_due() returns jsonb language sql security definer set search_path = '' as
  $$ select coalesce(jsonb_agg(to_jsonb(d) order by d.fire_at, d.clock nulls first), '[]') from private.due() d $$;
create function public.hub_mark(rows jsonb) returns void language sql security definer set search_path = '' as
  $$ insert into private.sent select (r->>'user_id')::uuid, r->>'item_id', (r->>'fire_at')::timestamptz from jsonb_array_elements(rows) r on conflict do nothing $$;
create function public.hub_config() returns jsonb language sql security definer set search_path = '' as
  $$ select jsonb_object_agg(key, value) from private.config $$;
create function public.hub_set_keys(pub text, priv text) returns void language sql security definer set search_path = '' as
  $$ insert into private.config values ('vapid_public', pub), ('vapid_private', priv) on conflict do nothing $$;
create function public.hub_code(code text, burn boolean) returns boolean language plpgsql security definer set search_path = '' as $$
declare h text := encode(extensions.digest(code, 'sha256'), 'hex'); ok boolean;
begin
  select exists (select 1 from private.setup_codes where hash = h and expires_at > now()) into ok;
  if ok and burn then delete from private.setup_codes where hash = h; end if;
  return ok;
end $$;
create function public.hub_owner() returns jsonb language sql security definer set search_path = '' as
  $$ select jsonb_build_object('id', id, 'email', email) from auth.users limit 1 $$;
revoke all on function public.hub_due(), public.hub_mark(jsonb), public.hub_config(), public.hub_set_keys(text,text), public.hub_code(text,boolean), public.hub_owner() from public, anon, authenticated;
grant execute on function public.hub_due(), public.hub_mark(jsonb), public.hub_config(), public.hub_set_keys(text,text), public.hub_code(text,boolean), public.hub_owner() to service_role;

select cron.schedule('hub-alerts', '* * * * *', 'select private.tick()');
select cron.schedule('hub-tidy', '17 8 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'; delete from private.sent where fire_at < now() - interval '7 days'$$);

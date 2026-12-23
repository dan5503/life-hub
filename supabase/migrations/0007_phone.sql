-- Reminders and notes sent by the owner's iPhone, with the same key as health data (private.health_key).
-- What the phone said last time, as a fingerprint, so changes made in the app aren't overwritten.
create table private.phone_seen (
  user_id uuid not null references auth.users on delete cascade,
  coll text not null check (coll in ('items','notes')),
  id text not null,
  mark text not null,
  gone boolean not null default false,
  primary key (user_id, coll, id)
);
create table private.phone_last (user_id uuid primary key references auth.users on delete cascade, at timestamptz not null);
alter table private.phone_seen enable row level security;
alter table private.phone_last enable row level security;

create function public.phone_seen(owner uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seen', coalesce((select jsonb_object_agg(coll, rows) from (
      select coll, jsonb_object_agg(id, jsonb_build_object('mark', mark, 'gone', gone)) as rows from private.phone_seen where user_id = owner group by coll) s), '{}'),
    'today', (now() at time zone coalesce((select tz from public.push_subs where user_id = owner order by seen_at desc limit 1), 'America/New_York'))::date) $$;
create function public.phone_status(owner uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('last_at', (select at from private.phone_last where user_id = owner)) $$;

-- All or nothing. A patch touches only things still in the app, so one deleted there doesn't come back.
create function public.phone_save(owner uuid, which text, add jsonb, patch jsonb, marks jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.docs (user_id, coll, id, data)
    select owner, which, a->>'id', a->'data' from jsonb_array_elements(add) a on conflict do nothing;
  update public.docs d set data = case when p->'data'->>'done' = 'false' then d.data - 'doneOn' else d.data end || (p->'data')
    from jsonb_array_elements(patch) p
    where d.user_id = owner and d.coll = which and d.id = p->>'id'
      and not (p->'data'->>'done' = 'true' and d.data->>'done' = 'true'); -- already ticked in the app: keep its own day
  insert into private.phone_seen (user_id, coll, id, mark, gone)
    select owner, which, m->>'id', m->>'mark', (m->>'gone')::boolean from jsonb_array_elements(marks) m
    on conflict (user_id, coll, id) do update set mark = excluded.mark, gone = excluded.gone;
  insert into private.phone_last values (owner, now()) on conflict (user_id) do update set at = now();
end $$;

revoke all on function public.phone_seen(uuid), public.phone_status(uuid), public.phone_save(uuid,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.phone_seen(uuid), public.phone_status(uuid), public.phone_save(uuid,text,jsonb,jsonb,jsonb) to service_role;

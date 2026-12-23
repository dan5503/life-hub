-- Apple Watch workouts and daily health numbers, sent by the owner's phone with a key only it holds.
alter table public.docs drop constraint docs_coll_check;
alter table public.docs add constraint docs_coll_check check (coll in ('items','notes','workouts','calm','care','days','routine','settings','health'));

-- Only the key's hash is kept, so the key itself can't be read back.
create table private.health_key (
  user_id uuid primary key references auth.users on delete cascade,
  hash text not null unique,
  last_at timestamptz
);
-- Workouts already taken in, so one the owner deletes or edits doesn't come back.
create table private.health_seen (
  user_id uuid not null references auth.users on delete cascade,
  id text not null,
  primary key (user_id, id)
);
alter table private.health_key enable row level security;
alter table private.health_seen enable row level security;

create function public.health_set_key(owner uuid, key text) returns void language sql security definer set search_path = '' as $$
  insert into private.health_key (user_id, hash) values (owner, encode(extensions.digest(key, 'sha256'), 'hex'))
  on conflict (user_id) do update set hash = excluded.hash, last_at = null $$;
create function public.health_off(owner uuid) returns void language sql security definer set search_path = '' as
  $$ delete from private.health_key where user_id = owner $$;
create function public.health_status(owner uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', count(*) > 0, 'last_at', max(last_at)) from private.health_key where user_id = owner $$;
create function public.health_user(key text) returns uuid language sql stable security definer set search_path = '' as $$
  select user_id from private.health_key where hash = encode(extensions.digest(key, 'sha256'), 'hex') $$;

-- What is already there for the days being sent.
create function public.health_have(owner uuid, ids text[], days text[]) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seen', coalesce((select jsonb_agg(id) from private.health_seen where user_id = owner and id = any(ids)), '[]'),
    'workouts', coalesce((select jsonb_agg(data || jsonb_build_object('id', id)) from public.docs where user_id = owner and coll = 'workouts' and data->>'date' = any(days)), '[]'),
    'health', coalesce((select jsonb_object_agg(id, data) from public.docs where user_id = owner and coll = 'health' and id = any(days)), '{}')) $$;
-- All or nothing. A patch only adds fields, so it can't undo an edit made in the app meanwhile.
create function public.health_save(owner uuid, added jsonb, joined jsonb, days jsonb, ids text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.docs (user_id, coll, id, data)
    select owner, 'workouts', a->>'id', a - 'id' from jsonb_array_elements(added) a on conflict do nothing;
  update public.docs d set data = d.data || (j - 'id') from jsonb_array_elements(joined) j
    where d.user_id = owner and d.coll = 'workouts' and d.id = j->>'id';
  insert into public.docs (user_id, coll, id, data)
    select owner, 'health', h->>'date', h from jsonb_array_elements(days) h
    on conflict (user_id, coll, id) do update set data = public.docs.data || excluded.data;
  insert into private.health_seen select owner, unnest(ids) on conflict do nothing;
  update private.health_key set last_at = now() where user_id = owner;
end $$;

revoke all on function public.health_set_key(uuid,text), public.health_off(uuid), public.health_status(uuid), public.health_user(text), public.health_have(uuid,text[],text[]), public.health_save(uuid,jsonb,jsonb,jsonb,text[]) from public, anon, authenticated;
grant execute on function public.health_set_key(uuid,text), public.health_off(uuid), public.health_status(uuid), public.health_user(text), public.health_have(uuid,text[],text[]), public.health_save(uuid,jsonb,jsonb,jsonb,text[]) to service_role;

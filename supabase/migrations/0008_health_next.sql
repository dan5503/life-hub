-- The iPhone stops a shortcut at the first kind of health data it finds none of, or may not read. The shortcut therefore
-- asks which kinds to read next and sends each one as it goes. The first one that never arrives stopped the run: next
-- time it goes last, and after a second miss it rests for a few days.
create table private.health_tries (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null,
  pos int,               -- place in the run under way; empty once it has arrived
  misses int not null default 0,
  tried_at timestamptz,
  primary key (user_id, kind)
);
alter table private.health_tries enable row level security;

create function public.health_next(owner uuid, kinds text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare list jsonb;
begin
  insert into private.health_tries (user_id, kind) select owner, unnest(kinds) on conflict do nothing;
  update private.health_tries set misses = misses + 1
    where user_id = owner and pos = (select min(pos) from private.health_tries where user_id = owner);
  update private.health_tries set pos = null where user_id = owner;
  with next as (
    select kind, row_number() over (order by misses, array_position(kinds, kind)) as n from private.health_tries
    where user_id = owner and kind = any(kinds) and (misses < 2 or tried_at < now() - interval '3 days' * misses)
  ), saved as (
    update private.health_tries t set pos = next.n, tried_at = now() from next where t.user_id = owner and t.kind = next.kind
  )
  select coalesce(jsonb_agg(kind order by n), '[]') into list from next;
  return list;
end $$;
create function public.health_got(owner uuid, which text) returns void language sql security definer set search_path = '' as $$
  update private.health_tries set pos = null, misses = 0 where user_id = owner and kind = which $$;

-- A new key means the shortcut was just added again, so everything gets a fresh try.
create or replace function public.health_set_key(owner uuid, key text) returns void language sql security definer set search_path = '' as $$
  delete from private.health_tries where user_id = owner;
  insert into private.health_key (user_id, hash) values (owner, encode(extensions.digest(key, 'sha256'), 'hex'))
  on conflict (user_id) do update set hash = excluded.hash, last_at = null $$;

revoke all on function public.health_next(uuid,text[]), public.health_got(uuid,text), public.health_set_key(uuid,text) from public, anon, authenticated;
grant execute on function public.health_next(uuid,text[]), public.health_got(uuid,text), public.health_set_key(uuid,text) to service_role;

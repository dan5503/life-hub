-- When each kind last arrived, so the phone can be asked for only as much as is new.
alter table private.health_tries add column got_at timestamptz;

create function public.health_since(owner uuid, which text) returns numeric language sql stable security definer set search_path = '' as $$
  select extract(epoch from now() - got_at) / 3600 from private.health_tries where user_id = owner and kind = which $$;
create or replace function public.health_got(owner uuid, which text) returns void language sql security definer set search_path = '' as $$
  update private.health_tries set pos = null, misses = 0, got_at = now() where user_id = owner and kind = which $$;

-- As before, with two exceptions to the rest after a second miss. The heart never rests, because workouts come from it.
-- Weight rests for three months after one miss, since many people never record it and each miss shows them an error.
create or replace function public.health_next(owner uuid, kinds text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare list jsonb;
begin
  insert into private.health_tries (user_id, kind) select owner, unnest(kinds) on conflict do nothing;
  update private.health_tries set misses = misses + 1
    where user_id = owner and pos = (select min(pos) from private.health_tries where user_id = owner);
  update private.health_tries set pos = null where user_id = owner;
  with next as (
    select kind, row_number() over (order by misses, array_position(kinds, kind)) as n from private.health_tries
    where user_id = owner and kind = any(kinds) and case kind
      when 'beats' then true
      when 'weight' then misses < 1 or tried_at < now() - interval '90 days'
      else misses < 2 or tried_at < now() - interval '3 days' * misses end
  ), saved as (
    update private.health_tries t set pos = next.n, tried_at = now() from next where t.user_id = owner and t.kind = next.kind
  )
  select coalesce(jsonb_agg(kind order by n), '[]') into list from next;
  return list;
end $$;

revoke all on function public.health_since(uuid,text), public.health_got(uuid,text), public.health_next(uuid,text[]) from public, anon, authenticated;
grant execute on function public.health_since(uuid,text), public.health_got(uuid,text), public.health_next(uuid,text[]) to service_role;

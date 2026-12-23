-- Personal mail, read only. App passwords live in the encrypted vault; the app itself can never read them back.
create table private.mail_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  email text not null unique,
  provider text not null check (provider in ('gmail','icloud','yahoo')),
  secret_id uuid not null,
  added_at timestamptz not null default now(),
  tried_at timestamptz,
  ok_at timestamptz,
  backlog int,
  error text
);
create table private.mail (
  account_id uuid not null references private.mail_accounts on delete cascade,
  uidvalidity text not null,
  uid bigint not null,
  message_id text,
  sent_at timestamptz,
  sender text,
  recipient text,
  subject text,
  bulk boolean not null default false,
  body text,
  fetched_at timestamptz not null default now(),
  primary key (account_id, uidvalidity, uid)
);
create index mail_fetched on private.mail (fetched_at);
alter table private.mail_accounts enable row level security;
alter table private.mail enable row level security;

-- Removing an account, by any route, also removes its password.
create function private.mail_forget() returns trigger language plpgsql security definer set search_path = '' as $$
begin delete from vault.secrets where id = old.secret_id; return old; end $$;
create trigger forget after delete on private.mail_accounts for each row execute function private.mail_forget();

create function public.mail_add(owner uuid, addr text, kind text, pass text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a private.mail_accounts;
begin
  select * into a from private.mail_accounts where email = addr;
  if found then
    perform vault.update_secret(a.secret_id, pass);
    update private.mail_accounts set error = null, tried_at = null where id = a.id;
    return a.id;
  end if;
  insert into private.mail_accounts (user_id, email, provider, secret_id)
    values (owner, addr, kind, vault.create_secret(pass)) returning * into a;
  return a.id;
end $$;
create function public.mail_list(owner uuid) returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'provider', provider, 'ok_at', ok_at, 'backlog', backlog, 'error', error) order by added_at), '[]')
  from private.mail_accounts where user_id = owner $$;
create function public.mail_drop(owner uuid, account uuid) returns void language sql security definer set search_path = '' as
  $$ delete from private.mail_accounts where id = account and user_id = owner $$;

-- Due: more old mail to fetch, or an hour since the last look. A failing account waits an hour too.
create function private.mail_due() returns setof private.mail_accounts language sql stable set search_path = '' as $$
  select * from private.mail_accounts
  where tried_at is null or tried_at < now() - interval '1 hour'
    or (error is null and backlog > 0 and tried_at < now() - interval '90 seconds')
  order by tried_at nulls first limit 1 $$;
-- Hands over one due account and marks it tried, so two runs never take the same one.
create function public.mail_take() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a private.mail_accounts;
begin
  select * into a from private.mail_due();
  if not found then return null; end if;
  update private.mail_accounts set tried_at = now()
    where id = a.id and tried_at is not distinct from a.tried_at;
  if not found then return null; end if;
  return jsonb_build_object('id', a.id, 'email', a.email, 'provider', a.provider, 'ok_at', a.ok_at, 'backlog', a.backlog,
    'pass', (select decrypted_secret from vault.decrypted_secrets where id = a.secret_id));
end $$;
create function public.mail_known(account uuid, validity text) returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(uid), '[]') from private.mail where account_id = account and uidvalidity = validity $$;
create function public.mail_save(account uuid, validity text, rows jsonb, left_over int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.mail (account_id, uidvalidity, uid, message_id, sent_at, sender, recipient, subject, bulk, body)
  select account, validity, r.uid, r.message_id, r.sent_at, r.sender, r.recipient, r.subject, coalesce(r.bulk, false), r.body
  from jsonb_to_recordset(rows) r(uid bigint, message_id text, sent_at timestamptz, sender text, recipient text, subject text, bulk boolean, body text)
  on conflict do nothing;
  update private.mail_accounts set ok_at = now(), error = null, backlog = left_over where id = account;
end $$;
create function public.mail_fail(account uuid, why text) returns void language sql security definer set search_path = '' as
  $$ update private.mail_accounts set error = why where id = account $$;

revoke all on function public.mail_add(uuid,text,text,text), public.mail_list(uuid), public.mail_drop(uuid,uuid), public.mail_take(), public.mail_known(uuid,text), public.mail_save(uuid,text,jsonb,int), public.mail_fail(uuid,text) from public, anon, authenticated;
grant execute on function public.mail_add(uuid,text,text,text), public.mail_list(uuid), public.mail_drop(uuid,uuid), public.mail_take(), public.mail_known(uuid,text), public.mail_save(uuid,text,jsonb,int), public.mail_fail(uuid,text) to service_role;

create function private.mail_tick() returns void language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from private.mail_due()) then
    perform net.http_post(
      url := (select regexp_replace(value, '/hub$', '/mail') from private.config where key = 'function_url'),
      headers := jsonb_build_object('Content-Type','application/json','x-hub-secret',(select value from private.config where key = 'cron_secret')),
      body := '{"action":"sync"}'::jsonb, timeout_milliseconds := 120000);
  end if;
end $$;
select cron.schedule('hub-mail', '*/2 * * * *', 'select private.mail_tick()');
-- The words of a message go after 14 days. The rest goes after 75, past the 60-day look back, so nothing is fetched twice.
select cron.schedule('hub-mail-tidy', '27 8 * * *', $$update private.mail set body = null where body is not null and fetched_at < now() - interval '14 days'; delete from private.mail where coalesce(sent_at, fetched_at) < now() - interval '75 days' and fetched_at < now() - interval '14 days'$$);

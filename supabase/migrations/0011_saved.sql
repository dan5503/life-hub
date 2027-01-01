-- Saved posts from other apps, sorted by topic. Kept apart from docs, which the app reads again every two minutes.
-- data: {source: 'instagram' or 'facebook', topic, title, by, saved (ms), link, skip, and on a few rows pick (order), pickTitle, summary}
create table public.saved (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null check (length(id) between 1 and 200),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  added_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.saved enable row level security;
create policy own_saved on public.saved for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.saved from anon, authenticated;
grant select on public.saved to authenticated;
grant all on public.saved to service_role;

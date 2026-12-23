-- Settings, such as the owner's own calendar addresses, are one more kind of saved thing.
alter table public.docs drop constraint docs_coll_check;
alter table public.docs add constraint docs_coll_check check (coll in ('items','notes','workouts','calm','care','days','routine','settings'));

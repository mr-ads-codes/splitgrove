-- Apply to a new Tabwoven project only. No FlatLedger credentials or records.
create schema if not exists tabwoven_private;
revoke all on schema tabwoven_private from public, anon, authenticated;

create table tabwoven_private.usernames (
  username text primary key check (username ~ '^[a-z0-9_]{3,24}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table tabwoven_private.usernames enable row level security;
revoke all on table tabwoven_private.usernames from public, anon, authenticated;

create table tabwoven_private.login_attempts (
  bucket timestamptz not null,
  subject text not null,
  attempts integer not null,
  primary key (bucket, subject)
);
alter table tabwoven_private.login_attempts enable row level security;
revoke all on table tabwoven_private.login_attempts from public, anon, authenticated;

create function tabwoven_private.reserve_username() returns trigger
language plpgsql security definer set search_path = '' as $$
declare handle text := pg_catalog.lower(pg_catalog.btrim(coalesce(new.raw_user_meta_data ->> 'username','')));
begin
  if new.email is null or handle !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'A valid username and email are required';
  end if;
  insert into tabwoven_private.usernames(username,user_id) values (handle,new.id);
  return new;
end;
$$;
revoke all on function tabwoven_private.reserve_username() from public, anon, authenticated;
create trigger tabwoven_reserve_username after insert on auth.users
for each row execute function tabwoven_private.reserve_username();

create function public.tabwoven_username_login_lookup(p_username text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  window_start timestamptz := pg_catalog.date_bin(interval '10 minutes',pg_catalog.now(),'2000-01-01 00:00:00+00'::timestamptz);
  n integer;
  email_address text;
begin
  if p_username is null or p_username !~ '^[a-z0-9_]{3,24}$' then
    return pg_catalog.jsonb_build_object('allowed', false);
  end if;
  insert into tabwoven_private.login_attempts as a (bucket,subject,attempts)
  values (window_start,'global',1) on conflict (bucket,subject) do update set attempts=a.attempts+1
    where a.attempts < 500 returning attempts into n;
  if n is null then return pg_catalog.jsonb_build_object('allowed', false); end if;
  -- Clear expired counters once per window, using the global row as a guard.
  if n = 1 then delete from tabwoven_private.login_attempts where bucket < window_start - interval '1 day'; end if;
  n := null;
  insert into tabwoven_private.login_attempts as a (bucket,subject,attempts)
  values (window_start,'u:' || pg_catalog.md5(p_username),1) on conflict (bucket,subject) do update set attempts=a.attempts+1
    where a.attempts < 12 returning attempts into n;
  if n is null then return pg_catalog.jsonb_build_object('allowed', false); end if;
  select u.email into email_address from tabwoven_private.usernames h join auth.users u on u.id=h.user_id where h.username=p_username and u.email_confirmed_at is not null;
  return pg_catalog.jsonb_build_object('allowed',true,'email',email_address);
end;
$$;
revoke all on function public.tabwoven_username_login_lookup(text) from public, anon, authenticated;
grant execute on function public.tabwoven_username_login_lookup(text) to service_role;

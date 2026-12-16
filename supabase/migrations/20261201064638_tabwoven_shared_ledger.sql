-- New Tabwoven project only. Tables are not exposed by the Data API.
create table tabwoven_private.groups (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references tabwoven_private.usernames(user_id),
  name text not null check (char_length(btrim(name)) between 1 and 64), created_at timestamptz not null default now()
);
create table tabwoven_private.members (
  group_id uuid not null references tabwoven_private.groups(id), user_id uuid not null references tabwoven_private.usernames(user_id),
  joined_at timestamptz not null default now(), primary key (group_id,user_id)
);
create index tw_members_user on tabwoven_private.members(user_id,group_id);
create table tabwoven_private.invites (
  code_hash bytea primary key, group_id uuid not null references tabwoven_private.groups(id), expires_at timestamptz not null,
  used_by uuid references tabwoven_private.usernames(user_id)
);
create index tw_invites_group on tabwoven_private.invites(group_id,expires_at);
create table tabwoven_private.expenses (
  id uuid primary key default gen_random_uuid(), group_id uuid not null, payer uuid not null, date date not null,
  amount int not null check (amount between 1 and 1000000000), title text not null check(char_length(btrim(title)) between 1 and 80),
  category text not null check(category in ('Groceries','Utilities','Dining','Transport','Other')),
  created_at timestamptz not null default now(), unique (group_id,id),
  foreign key (group_id,payer) references tabwoven_private.members(group_id,user_id)
);
create index tw_expenses_period on tabwoven_private.expenses(group_id,date desc,created_at desc);
create table tabwoven_private.expense_shares (
  group_id uuid not null, expense_id uuid not null, user_id uuid not null,
  primary key (expense_id,user_id), foreign key (group_id,expense_id) references tabwoven_private.expenses(group_id,id),
  foreign key (group_id,user_id) references tabwoven_private.members(group_id,user_id)
);
create table tabwoven_private.payments (
  id uuid primary key default gen_random_uuid(), group_id uuid not null, sender uuid not null, recipient uuid not null,
  month date not null check(extract(day from month)=1), amount int not null check(amount between 1 and 1000000000),
  method text not null check(method in ('Cash','Online')), status text not null default 'pending' check(status in ('pending','confirmed','declined')),
  created_at timestamptz not null default now(), check(sender<>recipient),
  foreign key (group_id,sender) references tabwoven_private.members(group_id,user_id),
  foreign key (group_id,recipient) references tabwoven_private.members(group_id,user_id)
);
create index tw_payments_period on tabwoven_private.payments(group_id,month,created_at desc);
alter table tabwoven_private.groups enable row level security;
alter table tabwoven_private.members enable row level security;
alter table tabwoven_private.invites enable row level security;
alter table tabwoven_private.expenses enable row level security;
alter table tabwoven_private.expense_shares enable row level security;
alter table tabwoven_private.payments enable row level security;
revoke all on all tables in schema tabwoven_private from public, anon, authenticated;

-- All application access goes through this private function, with an authenticated
-- invoker-only API wrapper below. The gateway's caller identity is checked before
-- selecting or changing any records. User-editable JWT metadata is never used.
create function tabwoven_private.ledger_request(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid(); handle text; gid uuid; new_id uuid; period date;
  group_name text; code text; code_digest bytea; participants uuid[]; amount_minor int;
  party uuid; event_date date; method_text text; state text; result jsonb;
begin
  select h.username into handle from tabwoven_private.usernames h join auth.users u on u.id=h.user_id
    where u.id=viewer and u.email_confirmed_at is not null;
  if handle is null then raise exception using errcode='42501',message='Verify your email and sign in.'; end if;

  if p_action='groups' then
    select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'owner',g.owner_id=viewer) order by g.created_at),'[]'::jsonb)
      into result from tabwoven_private.groups g join tabwoven_private.members m on m.group_id=g.id and m.user_id=viewer;
    return jsonb_build_object('viewer',viewer,'username',handle,'groups',result);
  elsif p_action='create_group' then
    group_name:=btrim(p_data->>'name');
    if group_name is null or char_length(group_name) not between 1 and 64 then raise exception 'Enter a valid group name.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(viewer::text,12));
    if (select count(*) from tabwoven_private.groups where owner_id=viewer)>=30 then raise exception 'You’ve reached the group limit.'; end if;
    insert into tabwoven_private.groups(owner_id,name) values (viewer,group_name) returning id into gid;
    insert into tabwoven_private.members(group_id,user_id) values (gid,viewer);
    return jsonb_build_object('group_id',gid);
  elsif p_action='join' then
    code:=lower(btrim(p_data->>'code'));
    if code is null or code !~ '^[0-9a-f]{64}$' then raise exception 'This invitation is invalid or has expired.'; end if;
    code_digest:=sha256(convert_to(code,'UTF8'));
    select i.group_id into gid from tabwoven_private.invites i where i.code_hash=code_digest and i.used_by is null and i.expires_at>now();
    if gid is null then raise exception 'This invitation is invalid or has expired.'; end if;
    perform 1 from tabwoven_private.groups where id=gid for update;
    if exists(select 1 from tabwoven_private.members where group_id=gid and user_id=viewer) then return jsonb_build_object('group_id',gid); end if;
    if (select count(*) from tabwoven_private.members where group_id=gid)>=30 then raise exception 'This group has reached its member limit.'; end if;
    update tabwoven_private.invites set used_by=viewer where code_hash=code_digest and used_by is null and expires_at>now() returning group_id into gid;
    if gid is null then raise exception 'This invitation is invalid or has expired.'; end if;
    insert into tabwoven_private.members(group_id,user_id) values (gid,viewer);
    return jsonb_build_object('group_id',gid);
  end if;

  gid:=(p_data->>'group_id')::uuid;
  if not exists(select 1 from tabwoven_private.members where group_id=gid and user_id=viewer) then
    raise exception using errcode='42501',message='This group is not available to your account.';
  end if;

  if p_action='invite' then
    perform 1 from tabwoven_private.groups where id=gid and owner_id=viewer for update;
    if not found then raise exception using errcode='42501',message='Only the group owner can create invitations.'; end if;
    if (select count(*) from tabwoven_private.invites where group_id=gid and used_by is null and expires_at>now())>=30 then raise exception 'This group has too many active invitations.'; end if;
    code:=replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
    insert into tabwoven_private.invites(code_hash,group_id,expires_at) values(sha256(convert_to(code,'UTF8')),gid,now()+interval '7 days');
    return jsonb_build_object('code',code);
  elsif p_action='expense' then
    amount_minor:=(p_data->>'amount')::int;event_date:=(p_data->>'date')::date;
    if not coalesce(event_date between date '2000-01-01' and date '2100-12-31',false) then raise exception 'Enter a valid expense date.'; end if;
    if jsonb_typeof(p_data->'participants') is distinct from 'array' or jsonb_array_length(p_data->'participants') not between 1 and 30 then raise exception 'Select at least one group member.'; end if;
    select array_agg(distinct value::uuid) into participants from jsonb_array_elements_text(p_data->'participants');
    if exists(select 1 from unnest(participants) p where not exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=p)) then raise exception 'All participants must be group members.'; end if;
    insert into tabwoven_private.expenses(group_id,payer,date,amount,title,category)
    values(gid,viewer,event_date,amount_minor,btrim(p_data->>'title'),p_data->>'category') returning id into new_id;
    insert into tabwoven_private.expense_shares(group_id,expense_id,user_id) select gid,new_id,p from unnest(participants) p;
    return jsonb_build_object('id',new_id);
  elsif p_action='respond' then
    state:=p_data->>'decision';
    if state is null or state not in ('confirmed','declined') then raise exception 'Invalid payment response.'; end if;
    update tabwoven_private.payments set status=state where id=(p_data->>'id')::uuid and group_id=gid and recipient=viewer and status='pending' returning id into new_id;
    if new_id is null then raise exception using errcode='42501',message='Only the recipient can respond to a pending payment.'; end if;
    return jsonb_build_object('id',new_id);
  end if;

  if p_data->>'month' is null or p_data->>'month' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$|^2100-(0[1-9]|1[0-2])$' then raise exception 'Select a valid ledger month.'; end if;
  period:=((p_data->>'month')||'-01')::date;
  if p_action='payment' then
    party:=(p_data->>'recipient')::uuid; amount_minor:=(p_data->>'amount')::int;method_text:=p_data->>'method';
    if party=viewer or not exists(select 1 from tabwoven_private.members where group_id=gid and user_id=party) then raise exception 'Select another group member.'; end if;
    insert into tabwoven_private.payments(group_id,sender,recipient,month,amount,method) values(gid,viewer,party,period,amount_minor,method_text) returning id into new_id;
    return jsonb_build_object('id',new_id);
  elsif p_action='month' then
    return jsonb_build_object(
      'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',u.username,'initials',upper(left(u.username,2))) order by m.joined_at,m.user_id)
        from tabwoven_private.members m join tabwoven_private.usernames u on u.user_id=m.user_id where m.group_id=gid),'[]'::jsonb),
      'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'payer',e.payer,'date',e.date,'amount',e.amount,'title',e.title,'category',e.category,'participants',
        (select jsonb_agg(s.user_id order by s.user_id) from tabwoven_private.expense_shares s where s.expense_id=e.id and s.group_id=gid)) order by e.date,e.created_at,e.id)
        from tabwoven_private.expenses e where e.group_id=gid and e.date>=period and e.date<period+interval '1 month'),'[]'::jsonb),
      'settlements',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'from',p.sender,'to',p.recipient,'method',p.method,'month',to_char(p.month,'YYYY-MM'),'amount',p.amount,'status',p.status) order by p.created_at,p.id)
        from tabwoven_private.payments p where p.group_id=gid and p.month=period),'[]'::jsonb));
  end if;
  raise exception 'Unsupported ledger action.';
end;
$$;
revoke all on function tabwoven_private.ledger_request(text,jsonb) from public, anon, authenticated;
grant usage on schema tabwoven_private to authenticated;
grant execute on function tabwoven_private.ledger_request(text,jsonb) to authenticated;
create function public.tabwoven_ledger(p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select tabwoven_private.ledger_request(p_action,p_data); $$;
revoke all on function public.tabwoven_ledger(text,jsonb) from public, anon, authenticated;
grant execute on function public.tabwoven_ledger(text,jsonb) to authenticated;

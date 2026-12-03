-- Display names are separate from sign-in usernames and never grant permissions.
alter table tabwoven_private.usernames add column display_name text;

create function tabwoven_private.clean_display_name(p_name text)
returns text language plpgsql immutable strict set search_path='' as $$
declare clean text;
begin
  if char_length(p_name)>240 or p_name ~ U&'[\0001-\001F\007F-\009F\061C\200E\200F\2028-\202E\2066-\2069]' then
    return null;
  end if;
  clean:=btrim(regexp_replace(p_name, U&'[ \00A0\1680\2000-\200A\202F\205F\3000]+',' ','g'));
  if char_length(clean) not between 1 and 80 then return null; end if;
  return clean;
end;
$$;
revoke all on function tabwoven_private.clean_display_name(text) from public, anon, authenticated;

alter table tabwoven_private.usernames add constraint valid_display_name check (
  display_name is null or (tabwoven_private.clean_display_name(display_name) is not null
    and tabwoven_private.clean_display_name(display_name)=display_name)
);

create function tabwoven_private.display_initials(p_name text)
returns text language sql immutable set search_path='' as $$
  select case when p_name is null then 'M'
              when strpos(p_name,' ')=0 then upper(left(p_name,2))
              else upper(left(p_name,1)||left(regexp_replace(p_name,'^.* ',''),1)) end
$$;
revoke all on function tabwoven_private.display_initials(text) from public, anon, authenticated;

create or replace function tabwoven_private.reserve_username() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  handle text := lower(btrim(coalesce(new.raw_user_meta_data->>'username','')));
  name_value text;
begin
  if new.email is null or handle !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'A valid username and email are required';
  end if;
  -- Older clients may omit the field. They can add a name in the portal.
  if new.raw_user_meta_data ? 'display_name' then
    name_value := tabwoven_private.clean_display_name(new.raw_user_meta_data->>'display_name');
    if jsonb_typeof(new.raw_user_meta_data->'display_name') is distinct from 'string' or name_value is null then
      raise exception 'Enter a display name of 1 to 80 characters.';
    end if;
  end if;
  insert into tabwoven_private.usernames(username,user_id,display_name) values (handle,new.id,name_value);
  return new;
end;
$$;

create or replace function tabwoven_private.ledger_request(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid(); name_value text; gid uuid; new_id uuid; period date;
  group_name text; code text; code_digest bytea; participants uuid[]; amount_minor int;
  party uuid; event_date date; method_text text; state text; result jsonb;
  group_owner uuid; rejoining boolean;
begin
  select h.display_name into name_value from tabwoven_private.usernames h join auth.users u on u.id=h.user_id
    where u.id=viewer and u.email_confirmed_at is not null;
  if not found then raise exception using errcode='42501',message='Verify your email and sign in.'; end if;

  if p_action='groups' then
    select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'owner',g.owner_id=viewer) order by g.created_at,g.id),'[]'::jsonb)
      into result from tabwoven_private.groups g
      join tabwoven_private.members m on m.group_id=g.id and m.user_id=viewer and m.left_at is null;
    return jsonb_build_object('viewer',viewer,'display_name',name_value,'groups',result);
  elsif p_action='set_display_name' then
    if jsonb_typeof(p_data->'display_name') is distinct from 'string' then
      raise exception 'Enter a display name of 1 to 80 characters.';
    end if;
    name_value := tabwoven_private.clean_display_name(p_data->>'display_name');
    if name_value is null then raise exception 'Enter a display name of 1 to 80 characters.'; end if;
    update tabwoven_private.usernames h set display_name=name_value where h.user_id=viewer;
    return jsonb_build_object('display_name',name_value,'initials',tabwoven_private.display_initials(name_value));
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
    if not exists(select 1 from tabwoven_private.invites i where i.code_hash=code_digest and i.used_by is null and i.expires_at>now()) then
      raise exception 'This invitation is invalid or has expired.';
    end if;
    select m.left_at is not null into rejoining from tabwoven_private.members m where m.group_id=gid and m.user_id=viewer;
    if rejoining is false then return jsonb_build_object('group_id',gid,'rejoined',false); end if;
    if (select count(*) from tabwoven_private.members where group_id=gid and left_at is null)>=30 then raise exception 'This group has reached its member limit.'; end if;
    update tabwoven_private.invites set used_by=viewer where code_hash=code_digest and used_by is null and expires_at>now() returning group_id into gid;
    if gid is null then raise exception 'This invitation is invalid or has expired.'; end if;
    insert into tabwoven_private.members(group_id,user_id) values (gid,viewer)
      on conflict (group_id,user_id) do update set left_at=null;
    return jsonb_build_object('group_id',gid,'rejoined',coalesce(rejoining,false));
  end if;

  gid:=(p_data->>'group_id')::uuid;
  if not exists(select 1 from tabwoven_private.members where group_id=gid and user_id=viewer and left_at is null) then
    raise exception using errcode='42501',message='This group is not available to your account.';
  end if;
  -- Serialize leave/rejoin with writes, and wait out an in-progress change before reading history.
  if p_action='month' then
    select g.owner_id into group_owner from tabwoven_private.groups g where g.id=gid for share;
  else
    select g.owner_id into group_owner from tabwoven_private.groups g where g.id=gid for update;
  end if;
  if not exists(select 1 from tabwoven_private.members where group_id=gid and user_id=viewer and left_at is null) then
    raise exception using errcode='42501',message='This group is not available to your account.';
  end if;

  if p_action='leave' then
    if group_owner=viewer then
      party:=nullif(p_data->>'successor','')::uuid;
      if party=viewer or not exists(select 1 from tabwoven_private.members m
        where m.group_id=gid and m.user_id=party and m.left_at is null) then
        raise exception 'Choose another active member to take over before leaving this group.';
      end if;
      update tabwoven_private.groups set owner_id=party where id=gid;
    end if;
    update tabwoven_private.members set left_at=clock_timestamp() where group_id=gid and user_id=viewer;
    return jsonb_build_object('group_id',gid);
  elsif p_action='invite' then
    if group_owner is distinct from viewer then raise exception using errcode='42501',message='Only the group owner can create invitations.'; end if;
    if (select count(*) from tabwoven_private.invites where group_id=gid and used_by is null and expires_at>now())>=30 then raise exception 'This group has too many active invitations.'; end if;
    code:=replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
    insert into tabwoven_private.invites(code_hash,group_id,expires_at) values(sha256(convert_to(code,'UTF8')),gid,now()+interval '7 days');
    return jsonb_build_object('code',code);
  elsif p_action='expense' then
    amount_minor:=(p_data->>'amount')::int;event_date:=(p_data->>'date')::date;
    if not coalesce(event_date between date '2000-01-01' and date '2100-12-31',false) then raise exception 'Enter a valid expense date.'; end if;
    if jsonb_typeof(p_data->'participants') is distinct from 'array' then raise exception 'Select at least one group member.'; end if;
    if jsonb_array_length(p_data->'participants') not between 1 and 30 then raise exception 'Select at least one group member.'; end if;
    select array_agg(distinct value::uuid) into participants from jsonb_array_elements_text(p_data->'participants');
    if exists(select 1 from unnest(participants) p where not exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=p and m.left_at is null)) then raise exception 'Only active group members can share a new expense.'; end if;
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
    if party=viewer or not exists(select 1 from tabwoven_private.members where group_id=gid and user_id=party and left_at is null) then raise exception 'Select another active group member.'; end if;
    insert into tabwoven_private.payments(group_id,sender,recipient,month,amount,method) values(gid,viewer,party,period,amount_minor,method_text) returning id into new_id;
    return jsonb_build_object('id',new_id);
  elsif p_action='month' then
    return jsonb_build_object(
      'owner', group_owner=viewer,
      'history_start',to_char(least(
        (select e.date from tabwoven_private.expenses e where e.group_id=gid order by e.date limit 1),
        (select p.month from tabwoven_private.payments p where p.group_id=gid order by p.month limit 1)
      ),'YYYY-MM'),
      'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(u.display_name,'Member '||upper(left(m.user_id::text,6))),'initials',tabwoven_private.display_initials(u.display_name),'active',m.left_at is null) order by m.joined_at,m.user_id)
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

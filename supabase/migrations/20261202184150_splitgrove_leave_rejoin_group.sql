-- Retain the same membership key so historical expenses and payments remain linked.
alter table tabwoven_private.members add column left_at timestamptz;

create or replace function tabwoven_private.ledger_request(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid(); handle text; gid uuid; new_id uuid; period date;
  group_name text; code text; code_digest bytea; participants uuid[]; amount_minor int;
  party uuid; event_date date; method_text text; state text; result jsonb;
  group_owner uuid; rejoining boolean;
begin
  select h.username into handle from tabwoven_private.usernames h join auth.users u on u.id=h.user_id
    where u.id=viewer and u.email_confirmed_at is not null;
  if handle is null then raise exception using errcode='42501',message='Verify your email and sign in.'; end if;

  if p_action='groups' then
    select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'owner',g.owner_id=viewer) order by g.created_at,g.id),'[]'::jsonb)
      into result from tabwoven_private.groups g
      join tabwoven_private.members m on m.group_id=g.id and m.user_id=viewer and m.left_at is null;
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
      'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',u.username,'initials',upper(left(u.username,2)),'active',m.left_at is null) order by m.joined_at,m.user_id)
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

create or replace function tabwoven_private.change_own_expense(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  gid uuid;
  eid uuid;
  expense_title text;
  expense_category text;
  expense_date date;
  expense_amount integer;
  participants uuid[];
begin
  if viewer is null or not exists (
    select 1 from auth.users u where u.id=viewer and u.email_confirmed_at is not null
  ) then
    raise exception using errcode='42501',message='Verify your email and sign in.';
  end if;

  if p_action is null or p_action not in ('edit','remove') then
    raise exception 'Unsupported expense change.';
  end if;
  gid := (p_data->>'group_id')::uuid;
  eid := (p_data->>'id')::uuid;
  if not exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=viewer and m.left_at is null) then
    raise exception using errcode='42501',message='This group is not available to your account.';
  end if;
  perform 1 from tabwoven_private.groups g where g.id=gid for update;
  -- Lock a single writable expense. A group owner is not allowed to edit
  -- another member's entry. Treat missing and unauthorized rows alike.
  perform 1 from tabwoven_private.expenses e
  where e.id=eid and e.group_id=gid and e.payer=viewer
    and exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=viewer and m.left_at is null)
  for update;
  if not found then
    raise exception using errcode='42501',message='Only the person who added this expense can edit or remove it.';
  end if;

  if p_action='remove' then
    delete from tabwoven_private.expense_shares s where s.expense_id=eid and s.group_id=gid;
    delete from tabwoven_private.expenses e where e.id=eid and e.group_id=gid and e.payer=viewer;
    return jsonb_build_object('id',eid);
  end if;

  expense_title := btrim(p_data->>'title');
  expense_category := p_data->>'category';
  expense_date := (p_data->>'date')::date;
  expense_amount := (p_data->>'amount')::integer;
  if not coalesce(char_length(expense_title) between 1 and 80,false) then
    raise exception 'Enter an expense name of up to 80 characters.';
  end if;
  if not coalesce(expense_category in ('Groceries','Utilities','Dining','Transport','Other'),false) then
    raise exception 'Choose an expense category.';
  end if;
  if not coalesce(expense_date between date '2000-01-01' and date '2100-12-31',false) then
    raise exception 'Enter a valid expense date.';
  end if;
  if not coalesce(expense_amount between 1 and 1000000000,false) then
    raise exception 'Enter an amount of up to PKR 10,000,000.';
  end if;
  if jsonb_typeof(p_data->'participants') is distinct from 'array' then
    raise exception 'Select at least one group member.';
  end if;
  if jsonb_array_length(p_data->'participants') not between 1 and 30 then
    raise exception 'Select at least one group member.';
  end if;
  select array_agg(distinct x.value::uuid) into participants
    from jsonb_array_elements_text(p_data->'participants') as x(value);
  if exists (
    select 1 from unnest(participants) as x(user_id)
    where not exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=x.user_id and m.left_at is null)
      and not exists(select 1 from tabwoven_private.expense_shares s where s.group_id=gid and s.expense_id=eid and s.user_id=x.user_id)
  ) then
    raise exception 'Former members can only be kept on expenses they already shared.';
  end if;
  update tabwoven_private.expenses e
    set title=expense_title,category=expense_category,date=expense_date,amount=expense_amount
    where e.id=eid and e.group_id=gid and e.payer=viewer;
  delete from tabwoven_private.expense_shares s where s.expense_id=eid and s.group_id=gid;
  insert into tabwoven_private.expense_shares(group_id,expense_id,user_id)
    select gid,eid,x.user_id from unnest(participants) as x(user_id);
  return jsonb_build_object('id',eid);
end;
$$;

-- The existing ledger sets payer to auth.uid() when an expense is added.
-- Payer and group are immutable, so payer identifies the original author.
create function tabwoven_private.change_own_expense(p_action text,p_data jsonb)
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
  -- Lock a single writable expense. A group owner is not allowed to edit
  -- another member's entry. Treat missing and unauthorized rows alike.
  perform 1 from tabwoven_private.expenses e
  where e.id=eid and e.group_id=gid and e.payer=viewer
    and exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=viewer)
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
    where not exists(select 1 from tabwoven_private.members m where m.group_id=gid and m.user_id=x.user_id)
  ) then
    raise exception 'All participants must be group members.';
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

revoke all on function tabwoven_private.change_own_expense(text,jsonb) from public, anon, authenticated;
grant execute on function tabwoven_private.change_own_expense(text,jsonb) to authenticated;

create function public.splitgrove_expense_change(p_action text,p_data jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select tabwoven_private.change_own_expense(p_action,p_data);
$$;
revoke all on function public.splitgrove_expense_change(text,jsonb) from public, anon, authenticated;
grant execute on function public.splitgrove_expense_change(text,jsonb) to authenticated;

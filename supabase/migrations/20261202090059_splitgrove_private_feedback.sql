-- Feedback is available to project administrators, not to group members.
create table tabwoven_private.support_feedback (
  reference text primary key default ('SG-' || upper(left(replace(gen_random_uuid()::text,'-',''),16))),
  submitted_by uuid not null,
  reply_to text not null,
  kind text not null check (kind in ('complaint','suggestion')),
  subject text not null check (char_length(subject) between 5 and 120),
  details text not null check (char_length(details) between 15 and 2000),
  status text not null default 'new' check (status in ('new','reviewed','closed')),
  created_at timestamptz not null default now()
);
create index support_feedback_submitter_recent on tabwoven_private.support_feedback (submitted_by,created_at desc);
alter table tabwoven_private.support_feedback enable row level security;
revoke all on table tabwoven_private.support_feedback from public, anon, authenticated;

-- Use the verified account email rather than allowing clients to impersonate it.
-- This function has no read, update, or delete route for users.
create function tabwoven_private.submit_feedback(p_kind text,p_subject text,p_details text)
returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  viewer uuid := auth.uid();
  viewer_email text;
  clean_subject text;
  clean_details text;
  receipt text;
begin
  select u.email into viewer_email from auth.users u
  where u.id=viewer and u.email_confirmed_at is not null and u.email is not null;
  if viewer_email is null then
    raise exception using errcode='42501',message='Verify your email and sign in.';
  end if;

  if p_kind is null or p_kind not in ('complaint','suggestion') then
    raise exception 'Choose a feedback type.';
  end if;
  if p_subject is null or char_length(p_subject)>120 then
    raise exception 'Enter a subject of 5 to 120 characters.';
  end if;
  if p_details is null or char_length(p_details)>2000 then
    raise exception 'Enter details of 15 to 2,000 characters.';
  end if;
  clean_subject := regexp_replace(p_subject,'^[[:space:]]+|[[:space:]]+$','','g');
  clean_details := regexp_replace(p_details,'^[[:space:]]+|[[:space:]]+$','','g');
  if char_length(clean_subject)<5 then raise exception 'Enter a subject of 5 to 120 characters.'; end if;
  if char_length(clean_details)<15 then raise exception 'Enter details of 15 to 2,000 characters.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(viewer::text,66201));
  if (select count(*) from tabwoven_private.support_feedback f
      where f.submitted_by=viewer and f.created_at>=now()-interval '1 hour')>=5 then
    raise exception 'Feedback rate limit reached.';
  end if;

  insert into tabwoven_private.support_feedback(submitted_by,reply_to,kind,subject,details)
  values(viewer,viewer_email,p_kind,clean_subject,clean_details) returning reference into receipt;
  return jsonb_build_object('reference',receipt);
end;
$$;
revoke all on function tabwoven_private.submit_feedback(text,text,text) from public, anon, authenticated;
grant execute on function tabwoven_private.submit_feedback(text,text,text) to authenticated;

create function public.splitgrove_submit_feedback(p_kind text,p_subject text,p_details text)
returns jsonb language sql security invoker set search_path=''
as $$ select tabwoven_private.submit_feedback(p_kind,p_subject,p_details); $$;
revoke all on function public.splitgrove_submit_feedback(text,text,text) from public, anon, authenticated;
grant execute on function public.splitgrove_submit_feedback(text,text,text) to authenticated;

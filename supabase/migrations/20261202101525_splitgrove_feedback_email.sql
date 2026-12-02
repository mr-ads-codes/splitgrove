-- The database remains the source of truth. Only new feedback enters the mail queue,
-- and sending never runs inside a user's feedback submission transaction.
create schema if not exists splitgrove_feedback_transport;
create extension if not exists http with schema splitgrove_feedback_transport;
revoke all on schema splitgrove_feedback_transport from public, anon, authenticated;
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

alter table tabwoven_private.support_feedback
  add column email_state text check (email_state in ('pending', 'sent', 'failed')),
  add column email_attempts smallint not null default 0,
  add column email_after timestamptz not null default now(),
  add column email_sent_at timestamptz,
  add column email_last_result text;
alter table tabwoven_private.support_feedback alter column email_state set default 'pending';
create index support_feedback_email_pending
  on tabwoven_private.support_feedback (email_after, reference) where email_state = 'pending';

-- Cron's owner-only worker. The sender and recipient are the same configured mailbox.
-- Neither the token nor the provider's raw response is persisted with feedback.
create function tabwoven_private.send_feedback_email_batch()
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  api_token text;
  recipient text;
  mailbox_id text;
  account splitgrove_feedback_transport.http_response;
  request_headers splitgrove_feedback_transport.http_header[];
  batch_refs text[];
  entry record;
  status_code integer;
  discovery_error text;
  attempts integer;
begin
  if not pg_try_advisory_xact_lock(990731624, 1) then return; end if;

  select array_agg(due.reference order by due.email_after, due.reference) into batch_refs
  from (
    select f.reference, f.email_after from tabwoven_private.support_feedback f
    where f.email_state = 'pending' and f.email_after <= now()
    order by f.email_after, f.reference limit 4
  ) due;
  if batch_refs is null then return; end if;

  select nullif(btrim(s.decrypted_secret), '') into api_token from vault.decrypted_secrets s
    where s.name = 'splitgrove_feedback_hostinger_api_token';
  select nullif(btrim(s.decrypted_secret), '') into recipient from vault.decrypted_secrets s
    where s.name = 'splitgrove_feedback_recipient';
  if api_token is null or recipient is null then return; end if;

  request_headers := array[
    row('Authorization', 'Bearer ' || api_token)::splitgrove_feedback_transport.http_header,
    row('Accept', 'application/json')::splitgrove_feedback_transport.http_header
  ];
  perform set_config('http.curlopt_connecttimeout_ms', '2500', true);
  perform set_config('http.curlopt_timeout_ms', '6500', true);
  perform set_config('http.curlopt_ssl_verifyhost', '2', true);
  perform set_config('http.curlopt_ssl_verifypeer', '1', true);

  begin
    select * into account from splitgrove_feedback_transport.http(row(
      'GET', 'https://api.mail.hostinger.com/api/v1/me', request_headers, null, null
    )::splitgrove_feedback_transport.http_request);
    if account.status = 200 then
      select candidate->>'resourceId' into mailbox_id
        from jsonb_array_elements(account.content::jsonb #> '{data,mailboxes}') candidate
        where lower(candidate->>'address') = lower(recipient)
          and candidate->>'resourceId' ~ '^AC[A-Za-z0-9]{1,80}$'
        limit 1;
      if mailbox_id is null then discovery_error := 'mailbox_unavailable'; end if;
    else
      discovery_error := 'account_http_' || coalesce(account.status::text, 'unknown');
    end if;
  exception when others then
    discovery_error := 'account_transport_error';
  end;

  if discovery_error is not null then
    update tabwoven_private.support_feedback
      set email_last_result = discovery_error, email_after = now() + interval '15 minutes'
      where reference = any(batch_refs);
    return;
  end if;

  for entry in
    select f.reference, f.kind, f.subject, f.details, f.reply_to, f.email_attempts
      from tabwoven_private.support_feedback f where f.reference = any(batch_refs)
      order by f.email_after, f.reference
  loop
    begin
      select r.status into status_code from splitgrove_feedback_transport.http(row(
        'POST', 'https://api.mail.hostinger.com/api/v1/mailboxes/' || mailbox_id || '/send',
        request_headers, 'application/json',
        jsonb_build_object(
          'to', jsonb_build_array(recipient),
          'subject', format('Splitgrove %s · %s', entry.kind, entry.reference),
          'text', format(E'New Splitgrove %s\n\nReference: %s\nSubject: %s\nVerified reply address: %s\n\nMessage:\n%s\n\nThis message was submitted by a Splitgrove user. A copy remains in the private feedback inbox.',
            entry.kind, entry.reference, entry.subject, entry.reply_to, entry.details)
        )::text
      )::splitgrove_feedback_transport.http_request) r;
    exception when others then
      status_code := null;
    end;

    attempts := entry.email_attempts + 1;
    if status_code in (401, 403, 404) then
      update tabwoven_private.support_feedback
        set email_last_result = 'send_http_' || status_code, email_after = now() + interval '15 minutes'
        where reference = any(batch_refs) and email_state = 'pending';
      return;
    elsif status_code = 204 then
      update tabwoven_private.support_feedback
        set email_state = 'sent', email_attempts = attempts, email_sent_at = now(), email_last_result = 'accepted'
        where reference = entry.reference;
    else
      update tabwoven_private.support_feedback
        set email_state = case when attempts >= 5 or status_code = 422 then 'failed' else 'pending' end,
            email_attempts = attempts,
            email_after = now() + (5 * attempts * interval '1 minute'),
            email_last_result = 'send_' || coalesce('http_' || status_code, 'transport_error')
        where reference = entry.reference;
      -- When the provider throttles one email, pause the rest of this batch too.
      if status_code = 429 then
        update tabwoven_private.support_feedback set email_after = greatest(email_after, now() + interval '5 minutes')
          where reference = any(batch_refs) and email_state = 'pending';
        return;
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function tabwoven_private.send_feedback_email_batch() from public, anon, authenticated, service_role;

select cron.schedule('splitgrove-feedback-email', '* * * * *',
  'select tabwoven_private.send_feedback_email_batch();');

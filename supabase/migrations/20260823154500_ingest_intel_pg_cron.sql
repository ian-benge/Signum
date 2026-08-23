-- Vercel Hobby only allows daily crons. Canonical ingest / report-worker /
-- desk-intel polls use pg_cron + pg_net, same pattern as brokerage and scanner.
-- Bearer token is vault.decrypted_secrets.brokerage_cron_secret. Do not put
-- that secret in this file.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create schema if not exists private;

create or replace function private.invoke_app_cron(path text)
returns bigint
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  request_id bigint;
  app_url text;
  cron_secret text;
begin
  if path is null or left(path, 1) <> '/' then
    raise warning 'app cron skipped: path must start with /';
    return null;
  end if;

  select decrypted_secret into app_url
  from vault.decrypted_secrets
  where name = 'brokerage_cron_url'
  limit 1;

  select decrypted_secret into cron_secret
  from vault.decrypted_secrets
  where name = 'brokerage_cron_secret'
  limit 1;

  if cron_secret is null or btrim(cron_secret) = '' then
    raise warning 'app cron skipped: vault secret brokerage_cron_secret is missing';
    return null;
  end if;

  app_url := rtrim(
    coalesce(nullif(btrim(app_url), ''), 'https://ibmarketdata.vercel.app'),
    '/'
  );

  select net.http_post(
    url := app_url || path,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || cron_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 100000
  )
  into request_id;

  return request_id;
end;
$$;

revoke all on function private.invoke_app_cron(text) from public, anon, authenticated;
grant execute on function private.invoke_app_cron(text) to postgres;

select cron.unschedule(jobid)
from cron.job
where jobname in ('ingest-tick', 'report-worker', 'desk-intel');

select cron.schedule(
  'ingest-tick',
  '*/5 * * * *',
  $$select private.invoke_app_cron('/api/cron/tick')$$
);

select cron.schedule(
  'report-worker',
  '2-59/5 * * * *',
  $$select private.invoke_app_cron('/api/cron/worker')$$
);

select cron.schedule(
  'desk-intel',
  '1-59/15 * * * *',
  $$select private.invoke_app_cron('/api/cron/intel')$$
);

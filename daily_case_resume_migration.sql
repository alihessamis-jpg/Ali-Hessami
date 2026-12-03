-- Daily Case — resume stalled pipelines (every minute, pg_cron).
--
-- This is the version that runs in the database today, recorded here so a
-- redeploy from the repo does not bring back the broken one. The earlier
-- version called net.http_post() with a bare SELECT inside PL/pgSQL, which
-- has no destination ("query has no destination for result data") and made
-- the job fail every minute; it now loops over the claimed rows and uses
-- PERFORM.
--
-- daily_case_resilience_migration.sql (run after this file) extends the
-- function with next_attempt_at backoff and longer caps.
-- Safe to run more than once.

create or replace function public.daily_case_resume_stalled()
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions', 'vault'
as $function$
declare
  v_secret text;
  r record;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'daily_case_secret';
  if v_secret is null then
    raise warning '[daily-case] resume: daily_case_secret not found';
    return;
  end if;

  -- give up on a row that has been stalling for too long
  update daily_cases
     set status = 'failed',
         error = coalesce(nullif(error, ''), 'ساخت کیس روی سرور نیمه‌کاره ماند؛ دوباره تلاش کنید.'),
         work = null,
         phase = null
   where status = 'generating'
     and created_at < now() - interval '25 minutes';

  -- claim and resume the rest (loop + PERFORM: a bare SELECT has no destination in plpgsql)
  for r in
    update daily_cases
       set phase_at = now()
     where status = 'generating'
       and phase is not null
       and coalesce(phase_at, created_at) < now() - interval '3 minutes'
    returning id, owner_id
  loop
    perform net.http_post(
      url := 'https://yguoxkixgsjoellewvch.supabase.co/functions/v1/generate-daily-case',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-case-secret', v_secret),
      body := jsonb_build_object('action', 'step', 'caseId', r.id, 'ownerId', r.owner_id),
      timeout_milliseconds := 10000
    );
  end loop;
end;
$function$;

revoke all on function public.daily_case_resume_stalled() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and not exists (select 1 from cron.job where jobname = 'daily-case-resume') then
    perform cron.schedule('daily-case-resume', '* * * * *', 'select public.daily_case_resume_stalled();');
  end if;
end;
$$;

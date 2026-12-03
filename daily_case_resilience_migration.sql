-- Daily Case — retry instead of fail (run after daily_case_resume_migration.sql).
--
-- 1. next_attempt_at: when a model provider is out of quota, down or too slow
--    (429 / 503 / 504), generate-daily-case keeps the row 'generating' and
--    sets next_attempt_at 1, 5 or 15 minutes ahead (4 attempts per phase).
--    The resume cron starts the phase again once that time has passed.
-- 2. Caps: a daily case may keep trying for 3 hours, an extra (manual) one
--    for 40 minutes (the backoff alone is 21 min). Past that it is failed.
-- 3. Failed rows are kept as a log. The one-daily-case-per-day rule now
--    ignores them, so a retry inserts a new row next to the failed one.
-- 4. A second daily run at 08:10 UTC (11:40 Tehran, just after the Gemini quota
--    resets at midnight Pacific): if the 23:30 UTC run did
--    not produce a ready case, it starts one again. ({"action":"cron"} is
--    idempotent: a ready or still-live case is left alone.)
-- Safe to run more than once.

alter table public.daily_cases add column if not exists next_attempt_at timestamptz;

drop index if exists public.daily_cases_one_daily_per_day;
create unique index if not exists daily_cases_one_live_daily_per_day
    on public.daily_cases (owner_id, case_date) where kind = 'daily' and status <> 'failed';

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

  -- give up on a row that has been trying for too long (keeps the last provider error)
  update daily_cases
     set status = 'failed',
         error = coalesce(nullif(error, ''), 'ساخت کیس روی سرور نیمه‌کاره ماند؛ دوباره تلاش کنید.'),
         work = null,
         phase = null,
         next_attempt_at = null
   where status = 'generating'
     and created_at < now() - case when kind = 'daily' then interval '3 hours' else interval '40 minutes' end;

  -- claim and resume: rows whose backoff is over, and rows whose phase died
  -- (loop + PERFORM: a bare SELECT has no destination in plpgsql)
  for r in
    update daily_cases
       set phase_at = now(),
           next_attempt_at = null
     where status = 'generating'
       and phase is not null
       and case
             when next_attempt_at is not null then next_attempt_at <= now()
             else coalesce(phase_at, created_at) < now() - interval '3 minutes'
           end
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
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (select 1 from cron.job where jobname = 'daily-case-resume') then
      perform cron.schedule('daily-case-resume', '* * * * *', 'select public.daily_case_resume_stalled();');
    end if;
    perform cron.unschedule(jobid) from cron.job where jobname = 'daily-case-retry';
    perform cron.schedule(
      'daily-case-retry',
      '10 8 * * *',
      $job$
      select net.http_post(
        url := 'https://yguoxkixgsjoellewvch.supabase.co/functions/v1/generate-daily-case',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-case-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'daily_case_secret')),
        body := '{"action":"cron"}'::jsonb,
        timeout_milliseconds := 60000
      );
      $job$
    );
  end if;
end;
$$;

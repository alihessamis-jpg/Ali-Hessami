-- Daily Case — wait for the AI quota reset (run after daily_case_resilience_migration.sql).
--
-- When every AI engine is out of its daily quota (Gemini resets at midnight
-- Pacific = 11:30 Tehran in winter, 10:30 in summer), generate-daily-case no
-- longer retries 1, 5 and 15 minutes later: it keeps the row 'generating' with
-- next_attempt_at just after the reset and work.quotaResetAt set. That wait
-- can be longer than the 3 h / 40 min cap, so the cap now counts from
-- work.quotaResetAt when there is one. Nothing else changes.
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

  -- give up on a row that has been trying for too long (keeps the last provider error).
  -- A row that waited for a daily quota reset counts its time from that reset.
  update daily_cases
     set status = 'failed',
         error = coalesce(nullif(error, ''), 'ساخت کیس روی سرور نیمه‌کاره ماند؛ دوباره تلاش کنید.'),
         work = null,
         phase = null,
         next_attempt_at = null
   where status = 'generating'
     and greatest(created_at, coalesce((work->>'quotaResetAt')::timestamptz, created_at))
         < now() - case when kind = 'daily' then interval '3 hours' else interval '40 minutes' end;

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

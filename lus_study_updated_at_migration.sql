-- LUS thesis: lus_study_sessions.updated_at, kept current by a trigger.
-- The bedside form compares it with the on-device draft's time and drops a
-- draft that is older than the server copy (e.g. after a correction made from
-- another device), so stale numbers are no longer restored. Idempotent.

alter table public.lus_study_sessions
    add column if not exists updated_at timestamptz not null default now();

create or replace function public.lus_study_sessions_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists lus_study_sessions_touch_updated_at on public.lus_study_sessions;
create trigger lus_study_sessions_touch_updated_at
  before update on public.lus_study_sessions
  for each row execute function public.lus_study_sessions_touch_updated_at();

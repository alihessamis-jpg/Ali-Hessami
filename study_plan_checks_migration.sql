-- Daily study plan (برنامه امروز) on the Today page.
-- Most steps are detected from existing data (case attempts, reading log,
-- board question attempts, card reviews). This table keeps what cannot be
-- recomputed later: a step the user ticked by hand, and a step that was
-- detected as done on that day (e.g. "due cards cleared"), so the weekly
-- chart stays accurate for past days.
create table if not exists public.study_plan_checks (
    owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
    day         date not null,
    step        text not null,
    done        boolean not null default true,
    source      text not null default 'manual' check (source in ('manual', 'auto')),
    updated_at  timestamptz not null default now(),
    primary key (owner_id, day, step)
);

alter table public.study_plan_checks enable row level security;

drop policy if exists study_plan_checks_self_access on public.study_plan_checks;
create policy study_plan_checks_self_access on public.study_plan_checks
    for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

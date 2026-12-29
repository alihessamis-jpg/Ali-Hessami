-- Nephron — fellowship procedure tally (Case Log → «پروسیجرهای دوره فلوشیپ»).
--
-- Keeps a running count of procedures done during fellowship (e.g. kidney
-- biopsy, CAPD catheter insertion). `baseline_count` is the total as of
-- `as_of`; Case Log entries dated after `as_of` whose procedure matches one of
-- `match_terms` are added on top in the app, so the count keeps growing as new
-- procedures are logged.
--
-- Safe to run multiple times (idempotent).

create table if not exists public.procedure_tallies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  procedure text not null,
  label_fa text,
  match_terms text[] not null default '{}',
  baseline_count integer not null default 0 check (baseline_count >= 0),
  as_of date not null default current_date,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, procedure)
);

alter table public.procedure_tallies enable row level security;

drop policy if exists "procedure_tallies owner" on public.procedure_tallies;
create policy "procedure_tallies owner" on public.procedure_tallies
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

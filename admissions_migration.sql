-- admissions_migration.sql
--
-- Admission history. One row per hospital stay of a patient: the day they
-- were admitted, the day they left (discharge or death), the diagnosis at
-- the time and how the stay ended. Written by the app when a patient is
-- discharged, re-admitted or marked expired; the current, still-open stay
-- stays on patients.doa as before.
--
-- Dates here are real Gregorian dates (the app converts the Shamsi DOA).
-- Private to the owner like every other table (RLS on owner_id).
-- Idempotent: safe to run more than once. Run it in the Supabase SQL editor.

create table if not exists public.admissions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  patient_id uuid not null references public.patients (id) on delete cascade,
  admitted_on date not null,
  discharged_on date,
  diagnosis text,
  outcome text check (outcome is null or outcome in ('discharged', 'expired', 'transferred', 'other')),
  notes text,
  created_at timestamptz not null default now(),
  constraint admissions_dates_ok check (discharged_on is null or discharged_on >= admitted_on),
  constraint admissions_patient_admitted_unique unique (patient_id, admitted_on)
);

create index if not exists admissions_owner_id_idx on public.admissions (owner_id);
create index if not exists admissions_patient_id_idx on public.admissions (patient_id, admitted_on desc);

alter table public.admissions enable row level security;

drop policy if exists admissions_owner_access on public.admissions;
create policy admissions_owner_access on public.admissions
  for all
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.patients p where p.id = admissions.patient_id and p.owner_id = (select auth.uid()))
  );

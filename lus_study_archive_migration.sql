-- LUS thesis: archive for pre-randomization (pilot) data + HD start time.
--   * lus_study_sessions.archived / archived_at / archive_label — archived
--     sessions stay in the database (nothing is deleted) but are left out of
--     the study views, charts and CSV; they are listed in their own archive.
--   * lus_study_enrollment_archive — a full JSON copy of each archived
--     enrollment, so a patient can be enrolled again from scratch (the live
--     table allows one enrollment per patient). RLS as the live tables.
--   * lus_study_sessions.hd_start_time — dialysis start (HH:MM), used for the
--     end-of-HD alarm and the post-HD scan window.
-- Idempotent.

alter table public.lus_study_sessions
    add column if not exists archived       boolean not null default false,
    add column if not exists archived_at    timestamptz,
    add column if not exists archive_label  text,
    add column if not exists hd_start_time  text;

create index if not exists lus_study_sessions_archived_idx on public.lus_study_sessions (archived);

create table if not exists public.lus_study_enrollment_archive (
    id             uuid primary key default gen_random_uuid(),
    patient_id     uuid not null references public.patients(id) on delete cascade,
    archived_at    timestamptz not null default now(),
    archive_label  text,
    enrollment     jsonb not null
);
create index if not exists lus_study_enrollment_archive_patient_idx on public.lus_study_enrollment_archive (patient_id);

alter table public.lus_study_enrollment_archive enable row level security;

drop policy if exists lus_study_enrollment_archive_owner_access on public.lus_study_enrollment_archive;
create policy lus_study_enrollment_archive_owner_access on public.lus_study_enrollment_archive
    for all
    using (exists (select 1 from public.patients p where p.id = lus_study_enrollment_archive.patient_id and p.owner_id = (select auth.uid())))
    with check (exists (select 1 from public.patients p where p.id = lus_study_enrollment_archive.patient_id and p.owner_id = (select auth.uid())));

-- LUS thesis: allocate the group AFTER the baseline (day-1) measurement.
--   * lus_study_enrollments.study_group may now be null = "awaiting
--     allocation": the child is enrolled, eligibility checked and the day-1
--     pre/post-HD scans recorded before the matched-pair envelope is opened.
--   * lus_study_enrollments.allocation_date — when the group was assigned.
-- Idempotent.

alter table public.lus_study_enrollments
    alter column study_group drop not null;

alter table public.lus_study_enrollments
    add column if not exists allocation_date date;

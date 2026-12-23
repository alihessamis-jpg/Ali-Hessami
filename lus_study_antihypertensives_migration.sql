-- LUS thesis: antihypertensive regimen at each time point.
--   * lus_study_sessions.antihypertensives — list of drugs the child takes,
--     each {drug, dose, unit, frequency}. Most children take more than one.
--     antihypertensive_count is filled from this list by the app.
-- Idempotent.

alter table public.lus_study_sessions
    add column if not exists antihypertensives jsonb not null default '[]'::jsonb;

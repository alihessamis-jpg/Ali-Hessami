-- consults_migration.sql
--
-- «مشاوره‌ی بیماران بستری» (Consults section, /consults). Extends the existing
-- attending_consults table (Study Hub → Attending consults keeps working and
-- shares the same rows). Safe to run more than once; changes no existing data
-- and no RLS policy (the table already has owner-only RLS).
--
-- New columns:
--   patient_name, file_no   who the consult is about, for patients that are
--                           not in the patient list. Kept only in this table:
--                           the AI analysis never receives them (the assistant
--                           scrubs them out before anything leaves the server).
--   patient_age, patient_sex, ward
--   consult_question        what the consulting team asked
--   your_plan               your recommended work-up / management
--   attending_plan          the attending's recommended work-up / management
--   ai_conversation_id      the assistant conversation holding the analysis

alter table public.attending_consults add column if not exists patient_name text;
alter table public.attending_consults add column if not exists file_no text;
alter table public.attending_consults add column if not exists patient_age text;
alter table public.attending_consults add column if not exists patient_sex text;
alter table public.attending_consults add column if not exists ward text;
alter table public.attending_consults add column if not exists consult_question text;
alter table public.attending_consults add column if not exists your_plan text;
alter table public.attending_consults add column if not exists attending_plan text;
alter table public.attending_consults add column if not exists ai_conversation_id uuid
  references public.ai_conversations (id) on delete set null;

create index if not exists attending_consults_ai_conversation_id_idx on public.attending_consults (ai_conversation_id);

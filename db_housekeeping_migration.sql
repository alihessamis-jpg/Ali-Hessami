-- db_housekeeping_migration.sql
--
-- Supabase advisor housekeeping. Safe to run more than once; changes no data
-- and no RLS policy.
--
-- 1. Pins the search_path of 11 helper functions (advisor warning
--    "function_search_path_mutable"). The path is the same one they already
--    run with by default (public, then extensions), so behaviour is unchanged;
--    it only stops a caller from swapping it.
-- 2. Adds an index on 34 foreign-key columns that had none (advisor
--    "unindexed_foreign_keys"), so joins and deletes on them stay fast as the
--    tables grow.
--
-- Old *_backup_* tables are NOT dropped here: that is a separate, deliberate
-- step (see the end of this file).

-- 1. search_path
alter function public.ai_norm(text) set search_path = public, extensions, pg_temp;
alter function public.chunk_note(text,text) set search_path = public, extensions, pg_temp;
alter function public.cs_audit(integer,uuid) set search_path = public, extensions, pg_temp;
alter function public.cs_check(integer,uuid) set search_path = public, extensions, pg_temp;
alter function public.cs_src(integer,integer,integer,uuid) set search_path = public, extensions, pg_temp;
alter function public.nephron_autolink_chapter(uuid) set search_path = public, extensions, pg_temp;
alter function public.nephron_autolink_question(uuid) set search_path = public, extensions, pg_temp;
alter function public.nephron_autolink_trigger() set search_path = public, extensions, pg_temp;
alter function public.nephron_extract_anchored_paragraphs(text) set search_path = public, extensions, pg_temp;
alter function public.nephron_find_best_anchor(uuid,text,real) set search_path = public, extensions, pg_temp;
alter function public.nephron_flag_empty_explanation() set search_path = public, extensions, pg_temp;

-- 2. foreign-key indexes
create index if not exists academy_progress_topic_id_idx on public.academy_progress (topic_id);
create index if not exists academy_topics_owner_id_idx on public.academy_topics (owner_id);
create index if not exists ai_conversations_topic_id_idx on public.ai_conversations (topic_id);
create index if not exists ai_usage_events_conversation_id_idx on public.ai_usage_events (conversation_id);
create index if not exists ai_usage_events_owner_id_idx on public.ai_usage_events (owner_id);
create index if not exists attending_consults_built_case_id_idx on public.attending_consults (built_case_id);
create index if not exists attending_consults_patient_id_idx on public.attending_consults (patient_id);
create index if not exists board_question_attempts_question_id_idx on public.board_question_attempts (question_id);
create index if not exists case_attempts_case_id_idx on public.case_attempts (case_id);
create index if not exists case_attempts_review_item_id_idx on public.case_attempts (review_item_id);
create index if not exists case_images_owner_id_idx on public.case_images (owner_id);
create index if not exists case_log_entries_patient_id_idx on public.case_log_entries (patient_id);
create index if not exists chapter_topics_topic_id_idx on public.chapter_topics (topic_id);
create index if not exists checklist_completions_item_id_idx on public.checklist_completions (item_id);
create index if not exists checklist_templates_owner_id_idx on public.checklist_templates (owner_id);
create index if not exists daily_cases_topic_id_idx on public.daily_cases (topic_id);
create index if not exists dialysis_reference_owner_id_idx on public.dialysis_reference (owner_id);
create index if not exists flashcards_user_id_idx on public.flashcards (user_id);
create index if not exists imaging_challenges_owner_id_idx on public.imaging_challenges (owner_id);
create index if not exists knowledge_gaps_user_id_idx on public.knowledge_gaps (user_id);
create index if not exists lab_challenges_owner_id_idx on public.lab_challenges (owner_id);
create index if not exists library_card_mistakes_card_id_idx on public.library_card_mistakes (card_id);
create index if not exists library_card_mistakes_chapter_id_idx on public.library_card_mistakes (chapter_id);
create index if not exists library_cards_patient_id_idx on public.library_cards (patient_id);
create index if not exists library_chapter_figures_owner_id_idx on public.library_chapter_figures (owner_id);
create index if not exists library_chunks_book_id_idx on public.library_chunks (book_id);
create index if not exists library_highlights_owner_id_idx on public.library_highlights (owner_id);
create index if not exists personal_cases_source_patient_id_idx on public.personal_cases (source_patient_id);
create index if not exists personal_cases_user_id_idx on public.personal_cases (user_id);
create index if not exists reading_items_user_id_idx on public.reading_items (user_id);
create index if not exists reasoning_cases_owner_id_idx on public.reasoning_cases (owner_id);
create index if not exists research_fields_project_id_idx on public.research_fields (project_id);
create index if not exists research_projects_owner_id_idx on public.research_projects (owner_id);
create index if not exists study_notes_user_id_idx on public.study_notes (user_id);

-- 3. (optional, run only after deciding the copies are no longer needed)
-- These are one-off copies taken before earlier content imports. RLS is on
-- with no policy, so the app can't read them; they only take space.
-- drop table if exists public.academy_progress_backup_20261127;
-- drop table if exists public.academy_topic_patients_backup_20261127;
-- drop table if exists public.academy_topics_backup_20261127;
-- drop table if exists public.board_questions_backup_20261101;
-- drop table if exists public.library_chapters_note_backup_20261205;
-- drop table if exists public.reading_items_backup_20261127;

-- Nephron AI Multi-Engine · Phase 4 — usage tracking for the daily case and
-- chapter suggestions. Additive: only widens the allowed `action` values.
alter table public.ai_usage_events drop constraint if exists ai_usage_events_action_check;
alter table public.ai_usage_events add constraint ai_usage_events_action_check
  check (action in ('chat', 'flashcards', 'translate', 'transcribe', 'daily_case', 'suggest'));

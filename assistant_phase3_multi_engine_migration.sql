-- Nephron Assistant · Phase 3 — AI Multi-Engine bookkeeping
--
-- Backward compatible: only NEW tables + one function. Nothing existing is
-- altered or deleted. Both tables are server-side only: RLS is enabled with NO
-- policies and table privileges are revoked from anon/authenticated, so the
-- browser can neither read nor write them. The `assistant` Edge Function uses
-- the service-role key (which bypasses RLS) for these two tables only.
--
-- If this migration is not applied the assistant still works: cooldowns fall
-- back to per-instance memory, usage isn't recorded, and PAID providers stay
-- blocked (the budget guard fails closed when it can't read spend).

-- Provider/model cooldowns (survive Edge Function restarts)
create table if not exists public.ai_provider_health (
  key                text primary key,          -- "<provider>/<model>"
  provider           text not null,
  model              text not null,
  cooldown_until     timestamptz,
  last_error_kind    text,
  last_error_at      timestamptz,
  last_success_at    timestamptz,
  updated_at         timestamptz not null default now()
);
alter table public.ai_provider_health enable row level security;
revoke all on public.ai_provider_health from anon, authenticated;

-- One row per provider attempt: requests per provider, model, tokens, estimated cost
create table if not exists public.ai_usage_events (
  id               bigserial primary key,
  created_at       timestamptz not null default now(),
  owner_id         uuid references auth.users(id) on delete set null,
  conversation_id  uuid references public.ai_conversations(id) on delete set null,
  action           text not null check (action in ('chat', 'flashcards', 'translate', 'transcribe')),
  mode             text not null check (mode in ('study', 'patient', 'general')),
  provider         text not null,
  model            text not null,
  paid             boolean not null default false,
  outcome          text not null check (outcome in ('success', 'error')),
  error_kind       text,
  input_tokens     integer not null default 0,
  output_tokens    integer not null default 0,
  cached_tokens    integer not null default 0,
  est_cost_usd     numeric(12, 6) not null default 0
);
create index if not exists ai_usage_events_paid_idx on public.ai_usage_events (created_at) where paid;
create index if not exists ai_usage_events_provider_idx on public.ai_usage_events (provider, created_at desc);
alter table public.ai_usage_events enable row level security;
revoke all on public.ai_usage_events from anon, authenticated;
revoke all on sequence public.ai_usage_events_id_seq from anon, authenticated;

-- Paid spend so far (UTC day / UTC month / all time) for the budget guard
create or replace function public.ai_paid_spend()
returns table (day_usd numeric, month_usd numeric, total_usd numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select
    coalesce(sum(est_cost_usd) filter (where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce(sum(est_cost_usd) filter (where created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce(sum(est_cost_usd), 0)
  from public.ai_usage_events
  where paid
$$;
revoke all on function public.ai_paid_spend() from public, anon, authenticated;
grant execute on function public.ai_paid_spend() to service_role;

-- Handy report (run in the SQL editor):
--   select provider, model, paid, outcome, count(*), sum(input_tokens) in_tok,
--          sum(output_tokens) out_tok, round(sum(est_cost_usd), 4) usd
--   from ai_usage_events where created_at > now() - interval '7 days'
--   group by 1, 2, 3, 4 order by 1, 2;

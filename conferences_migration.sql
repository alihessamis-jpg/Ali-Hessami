-- Academy · Conferences
--
-- Conference talks (slides + speaker notes) get their own kind = 'conference'
-- in library_books, so they live in their own Academy tab instead of being
-- mixed with clinical practice guidelines, and so guideline search and the
-- daily case no longer treat the owner's own slides as guidelines.
-- Moves the existing conference rows (slug 'conf-…'). Idempotent; no data is
-- deleted and no chapter, note or figure is changed.

alter table public.library_books drop constraint if exists library_books_kind_check;
alter table public.library_books add constraint library_books_kind_check
  check (kind in ('book', 'guideline', 'center_protocol', 'domestic_protocol', 'pharmacopoeia', 'conference'));

update public.library_books set kind = 'conference' where slug like 'conf-%' and kind = 'guideline';

-- Own slides rank below every published source.
create or replace function public.kb_authority(kind text)
returns integer language sql immutable
set search_path to 'public', 'pg_temp'
as $$
  select case kind when 'center_protocol' then 1 when 'domestic_protocol' then 2
    when 'pharmacopoeia' then 3 when 'guideline' then 4 when 'conference' then 6 else 5 end
$$;

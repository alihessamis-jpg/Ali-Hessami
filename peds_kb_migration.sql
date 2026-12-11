-- Pediatric Knowledge Base («پایگاه دانش اطفال») — app wiring.
--
-- The kb_* tables, search_kb() and kb_authority() already exist (created with
-- the peds-kb-mcp server). This only lets library_books hold the protocol
-- kinds that search_kb ranks above guidelines and textbooks:
--   center_protocol > domestic_protocol > pharmacopoeia > guideline > book
-- Widening a CHECK constraint keeps every existing row valid. Idempotent.
-- Already applied to the live project; safe to run again in the SQL editor.

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.library_books'::regclass
      and conname = 'library_books_kind_check'
      and pg_get_constraintdef(oid) not like '%center_protocol%'
  ) then
    alter table public.library_books drop constraint library_books_kind_check;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.library_books'::regclass and conname = 'library_books_kind_check'
  ) then
    alter table public.library_books add constraint library_books_kind_check
      check (kind = any (array['book', 'guideline', 'center_protocol', 'domestic_protocol', 'pharmacopoeia']));
  end if;
end $$;

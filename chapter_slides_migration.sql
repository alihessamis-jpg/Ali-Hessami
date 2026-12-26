-- Academy · slides of a book chapter
--
-- A conference (library_books row, kind = 'conference') can point at the book
-- chapter it was made from, so the chapter's page can list its slides and the
-- slides can link back. The slides stay their own library entry with their own
-- upload: deleting the chapter only clears the link, and importing slides
-- never touches the chapter's note. Idempotent; the existing owner-only RLS
-- policy on library_books covers the new column.

alter table public.library_books
  add column if not exists source_chapter_id uuid references public.library_chapters (id) on delete set null;

create index if not exists library_books_source_chapter_id_idx on public.library_books (source_chapter_id);

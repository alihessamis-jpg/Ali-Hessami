-- source_search_migration.sql
-- Question-style searches over Nephron's own sources.
--
-- Typed questions ("درمان سندرم نفروتیک مقاوم به استروئید در کودکان چیست؟")
-- used to be searched word for word, so the AND pass found nothing and the
-- OR pass was dominated by words like «در», «به», «چیست». This:
--   * adds ai_keywords(q): the meaningful words of a question (Persian and
--     English stop-words, question words and punctuation removed);
--   * makes ai_query() build its pgroonga query from those keywords (falls
--     back to every word when a query is only stop-words), which every
--     search_* function and the AI assistant's library tools use;
--   * ranks search_library() hits by how many different keywords a passage
--     contains (and in its heading), before the pgroonga score.
-- Idempotent (create or replace). Applied by Claude; safe to re-run.

create or replace function public.ai_stopwords()
returns text[] language sql immutable as $$
  select array[
    -- Persian function words and question words
    'و','در','به','از','که','را','با','برای','این','آن','یک','تا','بر','هم','یا','اما','پس','اگر','چون','نیز','ها','های',
    'است','هست','بود','شود','شده','می','شد','کرد','کند','کنند','کنیم','کنم','دارد','دارند','داشت','باشد','باید','نمی','بی',
    'چیست','چی','چه','چرا','چطور','چگونه','کدام','کدوم','کی','کجا','چند','چقدر','آیا','است؟','هست؟','چیه','چیست؟','کنیم؟',
    'لطفا','لطفاً','توضیح','بده','بگو','بنویس','درباره','مورد','موارد','دربارهٔ','مثل','مانند','بین','روی','زیر','بالا',
    'هر','همه','بیشتر','کمتر','خیلی','نوع','انواع','کدامند','هستند','میشه','میشود','می‌شود',
    -- English
    'the','a','an','of','in','on','for','to','and','or','is','are','was','were','be','what','which','how','why','when',
    'who','does','do','did','with','by','at','from','as','about','into','than','that','this','these','those','it','its',
    'can','should','vs','versus','please','explain','tell','me'
  ]::text[]
$$;

create or replace function public.ai_keywords(q text)
returns text[] language sql immutable set search_path = public, extensions as $$
  select coalesce(array_agg(w order by ord), '{}')
  from (
    select distinct on (lower(w)) w, ord
    from unnest(regexp_split_to_array(
           btrim(regexp_replace(public.ai_norm(q), '[؟?!.,،؛;:()«»"''\[\]{}…]+', ' ', 'g')), '\s+'))
         with ordinality as t(w, ord)
    where w <> ''
      and not (lower(w) = any (public.ai_stopwords()))
      and (char_length(w) >= 2 or w ~ '^[0-9]+$')
    order by lower(w), ord
  ) k
$$;

create or replace function public.ai_query(q text, use_or boolean default false)
returns text language sql immutable set search_path = public, extensions as $$
  with kw as (select public.ai_keywords(q) as k)
  select coalesce(string_agg(pgroonga_query_escape(w), case when use_or then ' OR ' else ' ' end), '')
  from kw, unnest(case when cardinality(kw.k) > 0 then kw.k
                       else regexp_split_to_array(public.ai_norm(q), ' ') end) w
  where w <> ''
$$;

create or replace function public.search_library(q text, chapter uuid default null, k int default 8)
returns table (
  chunk_id uuid, book_id uuid, book_title text, chapter_id uuid, chapter_number int, chapter_title text,
  part_number int, section_idx int, sub_idx int, heading text, anchor text,
  page_from int, page_to int, content text, snippet text, score double precision)
language plpgsql stable security invoker
set search_path = public, extensions
set enable_seqscan = off
as $$
declare
  qq text;
  pass int;
  phrase text := lower(ai_norm(q));
  kw text[] := (select coalesce(array_agg(lower(x)), '{}') from unnest(ai_keywords(q)) x);
begin
  for pass in 1 .. 2 loop
    qq := ai_query(q, pass = 2);
    if qq = '' then return; end if;
    return query
      select ch.id, ch.book_id, b.title, ch.chapter_id, c.chapter_number, c.title,
             ch.part_number, ch.section_idx, ch.sub_idx, ch.heading, ch.anchor,
             ch.page_from, ch.page_to, ch.content,
             array_to_string((pgroonga_snippet_html(ch.content, pgroonga_query_extract_keywords(qq), 180))[1:2], ' … '),
             pgroonga_score(ch.tableoid, ch.ctid)
               -- every different keyword found in the passage, and in its heading / chapter title
               + 12 * (select count(*) from unnest(kw) w where strpos(lower(ch.content), w) > 0)
               + 8 * (select count(*) from unnest(kw) w where strpos(lower(ch.heading || ' ' || c.title), w) > 0)
               -- exact phrase in heading/chapter title, then anywhere in the chunk
               + case when strpos(lower(ch.heading), phrase) > 0 or strpos(lower(c.title), phrase) > 0 then 15 else 0 end
               + case when strpos(lower(ch.content), phrase) > 0 then 5 else 0 end
      from library_chunks ch
      join library_chapters c on c.id = ch.chapter_id
      left join library_books b on b.id = ch.book_id
      where ch.content &@~ qq
        and (search_library.chapter is null or ch.chapter_id = search_library.chapter)
      order by 16 desc
      limit greatest(1, least(k, 30));
    if found then return; end if;
  end loop;
end;
$$;

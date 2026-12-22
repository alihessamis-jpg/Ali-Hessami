-- search_v2_migration.sql
-- Search 2.0: board questions in the global search.
--
-- search_board_questions(q, k, sources) searches the whole question bank
-- (stem, options, explanation, topic, tags, fill-in answers) — board exams by
-- year, StatPearls, in-ward exams, AI-suggested — ranks hits by how many
-- distinct keywords of the question they contain, and returns each hit with
-- its source/year, type and the user's own last attempt (RLS-scoped).
-- board_question_sources() lists the sources with counts for the filter chips.
-- Uses ai_keywords()/ai_query() from source_search_migration.sql.
-- Idempotent (create or replace). Applied by Claude; safe to re-run.

create or replace function public.search_board_questions(q text, k int default 12, sources text[] default null)
returns table (
  question_id uuid, source text, question_type text, topic text, chapter_id uuid, chapter_title text,
  question text, options jsonb, correct_index int, correct_bool boolean, fill_answers jsonb,
  model_answer text, explanation text, snippet text,
  attempts int, last_correct boolean, score double precision)
language plpgsql stable security invoker
set search_path = public, extensions
as $$
declare
  qq text;
  pass int;
  kw text[] := (select coalesce(array_agg(lower(x)), '{}') from unnest(ai_keywords(q)) x);
begin
  for pass in 1 .. 2 loop
    qq := ai_query(q, pass = 2);
    if qq = '' then return; end if;
    return query
      with hits as (
        select bq.*,
               lower(bq.question || ' ' || coalesce(bq.options::text, '') || ' ' || coalesce(bq.explanation, '') || ' ' ||
                     coalesce(bq.topic, '') || ' ' || coalesce(bq.tags::text, '') || ' ' ||
                     coalesce(bq.fill_answers::text, '') || ' ' || coalesce(bq.model_answer, '')) as hay,
               pgroonga_score(bq.tableoid, bq.ctid) as pg
        from board_questions bq
        where array[bq.question, coalesce(bq.explanation, ''), coalesce(bq.options::text, ''), coalesce(bq.topic, ''),
                    coalesce(bq.tags::text, ''), coalesce(bq.model_answer, '')] &@~ qq
          and coalesce(bq.review_status, 'approved') = 'approved'
          and (sources is null or bq.source = any (sources))
      )
      select h.id, h.source, h.question_type, h.topic, h.chapter_id, c.title,
             h.question, h.options, h.correct_index, h.correct_bool, h.fill_answers, h.model_answer, h.explanation,
             array_to_string((pgroonga_snippet_html(h.question || E'\n' || coalesce(h.explanation, ''),
                              pgroonga_query_extract_keywords(qq), 160))[1:1], ''),
             (select count(*)::int from board_question_attempts a where a.question_id = h.id),
             (select a.is_correct from board_question_attempts a where a.question_id = h.id order by a.attempted_at desc limit 1),
             h.pg + 12 * (select count(*) from unnest(kw) w where strpos(h.hay, w) > 0)
                  + 6 * (select count(*) from unnest(kw) w where strpos(lower(h.question), w) > 0)
                  -- real board exams first on ties
                  + case when h.source like 'بورد%' then 3 else 0 end
      from hits h
      left join library_chapters c on c.id = h.chapter_id
      order by 17 desc
      limit greatest(1, least(k, 40));
    if found then return; end if;
  end loop;
end;
$$;

create or replace function public.board_question_sources()
returns table (source text, n int)
language sql stable security invoker set search_path = public as $$
  select s, count(*)::int
  from (select coalesce(source, 'بدون منبع') s from board_questions
        where coalesce(review_status, 'approved') = 'approved') x
  group by s
  order by (s like 'بورد%') desc, s desc
$$;

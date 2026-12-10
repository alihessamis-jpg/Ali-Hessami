-- rls_initplan_migration.sql
--
-- Performance only — access rules do not change.
--
-- Supabase's performance advisor (lint 0003 "auth_rls_initplan") flagged 58
-- row-level-security policies that call auth.uid() directly. Written that way,
-- Postgres re-runs auth.uid() once for EVERY row it checks. Wrapping it as
-- (select auth.uid()) lets Postgres compute it once per query instead, which
-- makes list pages (patients, labs, notes, library, flashcards…) cheaper as
-- the tables grow.
--
-- What this does, for every policy in schema public:
--   * rewrites each bare auth.uid() in USING / WITH CHECK to (select auth.uid())
--   * keeps the policy name, table, command, roles and every other condition
--     exactly as they are (ALTER POLICY only swaps the expressions)
--   * leaves policies that already use (select auth.uid()) untouched
--
-- Idempotent: running it again finds nothing left to rewrite.
-- Run it once in the Supabase SQL editor.

set local search_path = public;

do $$
declare
  p record;
  new_qual  text;
  new_check text;
  stmt      text;
  n         int := 0;
begin
  for p in
    select tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        -- a bare auth.uid() that is not already inside "SELECT auth.uid()"
        coalesce(qual, '')       ~ '(?<!SELECT )auth\.uid\(\)'
        or coalesce(with_check, '') ~ '(?<!SELECT )auth\.uid\(\)'
      )
  loop
    new_qual  := regexp_replace(p.qual,       '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
    new_check := regexp_replace(p.with_check, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');

    stmt := format('alter policy %I on public.%I', p.policyname, p.tablename);
    if new_qual is not null then
      stmt := stmt || format(' using (%s)', new_qual);
    end if;
    if new_check is not null then
      stmt := stmt || format(' with check (%s)', new_check);
    end if;

    execute stmt;
    n := n + 1;
  end loop;

  raise notice 'rls_initplan: % policies rewritten', n;
end
$$;

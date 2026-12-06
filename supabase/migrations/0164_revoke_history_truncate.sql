-- AUDIT-DEL-2 follow-on (sweep finding) — signed-in users still held TRUNCATE on three
-- history tables. TRUNCATE ignores RLS. The app can't issue it (PostgREST has no TRUNCATE),
-- so it wasn't reachable, but no signed-in role should hold it on history. No data changes.
REVOKE TRUNCATE ON public.activity_log, public.email_log, public.schedule_audit FROM authenticated, anon;

DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.activity_log', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.email_log', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.schedule_audit', 'TRUNCATE') THEN
    RAISE EXCEPTION '0164: history tables must not be truncatable by signed-in users';
  END IF;
END $$;

-- PERM-DB-2 addendum (Jay, 2026-12-06) — when Admin deletes audit history, Admin chooses:
--   • "delete with reason" — the deletion itself is recorded here, append-only: who, when,
--     which audit table, a snapshot of every row erased, and a mandatory reason. On
--     inspection, what Admin removed matches this record exactly.
--   • "delete with no trace" — the rows are erased and nothing records it.
-- The five Admin tools (one quote-audit row, a quote's whole audit history, a settings-
-- audit row, one stock movement, a product's whole movement history) run server-side
-- through the service role after requireAdmin; signed-in users can no longer delete audit
-- rows directly at all (0160).
--
-- audit_deletions: readable by Admin only; written only by the server (service role); no
-- UPDATE or DELETE for anyone signed in. Data: new table, 0 rows. Nothing else changes.

CREATE TABLE IF NOT EXISTS public.audit_deletions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_table  text NOT NULL CHECK (audit_table IN ('quote_audit_log', 'settings_audit_log', 'stock_movements')),
  scope        text NOT NULL,             -- e.g. "one row" / "all history for quote Q-123"
  row_count    integer NOT NULL,
  rows         jsonb NOT NULL,            -- snapshot of every row erased
  reason       text NOT NULL CHECK (length(btrim(reason)) >= 3),
  actor_id     uuid NOT NULL,
  actor_name   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_deletions_created_idx ON public.audit_deletions(created_at DESC);

ALTER TABLE public.audit_deletions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_deletions_select_admin ON public.audit_deletions;
CREATE POLICY audit_deletions_select_admin ON public.audit_deletions FOR SELECT TO authenticated
  USING (public.is_admin());
REVOKE ALL ON public.audit_deletions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_deletions FROM authenticated;
GRANT SELECT ON public.audit_deletions TO authenticated;

DO $chk$
BEGIN
  IF has_table_privilege('authenticated', 'public.audit_deletions', 'DELETE')
     OR has_table_privilege('authenticated', 'public.audit_deletions', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.audit_deletions', 'INSERT') THEN
    RAISE EXCEPTION '0162: audit_deletions must be server-written and append-only';
  END IF;
END $chk$;

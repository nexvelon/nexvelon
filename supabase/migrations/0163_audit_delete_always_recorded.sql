-- AUDIT-DEL-2 (Jay, 2026-12-06) — revises 0162: there is NO "delete with no trace".
--
-- Admin keeps the five delete tools (one quote-audit row, a quote's whole audit history,
-- a settings-audit row, one stock movement, a part's whole movement history). They have
-- ONE behaviour: every delete is itself written to the append-only public.audit_deletions
-- — who, when, a snapshot of every row erased, and a mandatory typed reason.
--
-- Why it's enforced here and not only in the app: every audit/history table is already
-- append-only for signed-in users, so the service role was the one remaining way to erase
-- history. This migration closes that from the database side, for ANY caller:
--
--   1. public.admin_delete_audit_rows(...) — the only way to delete audit rows. In one
--      transaction it snapshots the rows, writes the audit_deletions record (reason ≥ 3
--      chars, actor required), then deletes. Executable by service_role only.
--   2. A BEFORE DELETE trigger on quote_audit_log, settings_audit_log and stock_movements
--      refuses any delete that doesn't come from that function — service role included.
--      A BEFORE TRUNCATE trigger refuses TRUNCATE outright.
--   3. audit_deletions itself refuses UPDATE, DELETE and TRUNCATE from everyone,
--      service role included.
--   4. stock_movements.product_id was ON DELETE CASCADE: deleting a part silently erased
--      its movement history, for anyone with inventory:delete (Warehouse included). It is
--      now ON DELETE RESTRICT: a part with movement history can't be deleted.
--
-- A one-off clean-up of test data before go-live is a deliberate database-owner operation
-- (migration / SQL editor), not something the app can reach.
--
-- Data: no rows change. Row counts at writing: quote_audit_log 1950, settings_audit_log 0,
-- stock_movements 0, audit_deletions 0. Only triggers, a function and one FK rule change.

-- ── 1. The single recorded delete path ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_delete_audit_rows(
  p_table      text,
  p_column     text,
  p_value      uuid,
  p_scope      text,
  p_reason     text,
  p_actor_id   uuid,
  p_actor_name text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows  jsonb;
  v_count integer;
BEGIN
  IF NOT (
       (p_table = 'quote_audit_log'    AND p_column IN ('id', 'quote_id'))
    OR (p_table = 'settings_audit_log' AND p_column = 'id')
    OR (p_table = 'stock_movements'    AND p_column IN ('id', 'product_id'))
  ) THEN
    RAISE EXCEPTION 'admin_delete_audit_rows: % by % is not an allowed audit delete', p_table, p_column;
  END IF;
  IF p_value IS NULL THEN
    RAISE EXCEPTION 'admin_delete_audit_rows: no row given';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'admin_delete_audit_rows: a reason (at least 3 characters) is required';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'admin_delete_audit_rows: the deleting user is required';
  END IF;

  EXECUTE format(
    'SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb), count(*)::int FROM public.%I t WHERE t.%I = $1',
    p_table, p_column
  ) INTO v_rows, v_count USING p_value;

  IF v_count = 0 THEN
    RETURN 0;
  END IF;

  INSERT INTO public.audit_deletions (audit_table, scope, row_count, rows, reason, actor_id, actor_name)
  VALUES (p_table, coalesce(nullif(btrim(p_scope), ''), p_table), v_count, v_rows, btrim(p_reason), p_actor_id, p_actor_name);

  PERFORM set_config('nexvelon.audit_delete_recorded', 'on', true);
  EXECUTE format('DELETE FROM public.%I WHERE %I = $1', p_table, p_column) USING p_value;
  PERFORM set_config('nexvelon.audit_delete_recorded', '', true);

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_audit_rows(text, text, uuid, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_audit_rows(text, text, uuid, text, text, uuid, text) TO service_role;

-- ── 2. No other delete reaches the audit tables ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.audit_rows_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION '%: audit history cannot be truncated', TG_TABLE_NAME;
  END IF;
  IF coalesce(current_setting('nexvelon.audit_delete_recorded', true), '') <> 'on' THEN
    RAISE EXCEPTION '%: audit history can only be deleted with a recorded reason (admin_delete_audit_rows)', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quote_audit_log', 'settings_audit_log', 'stock_movements'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_delete_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_rows_delete_guard()', t || '_delete_guard', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_truncate_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.audit_rows_delete_guard()', t || '_truncate_guard', t);
  END LOOP;
END $$;

-- ── 3. The record of deletions can't itself be changed or erased ────────────────────
CREATE OR REPLACE FUNCTION public.audit_deletions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit_deletions is append-only: % is not allowed', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS audit_deletions_no_change ON public.audit_deletions;
CREATE TRIGGER audit_deletions_no_change BEFORE UPDATE OR DELETE ON public.audit_deletions
  FOR EACH ROW EXECUTE FUNCTION public.audit_deletions_immutable();
DROP TRIGGER IF EXISTS audit_deletions_no_truncate ON public.audit_deletions;
CREATE TRIGGER audit_deletions_no_truncate BEFORE TRUNCATE ON public.audit_deletions
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_deletions_immutable();
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_deletions FROM service_role;

-- ── 4. Deleting a part no longer erases its movement history ────────────────────────
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.stock_movements'::regclass AND contype = 'f'
     AND confrelid = 'public.inventory_products'::regclass;
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.stock_movements DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE public.stock_movements
    ADD CONSTRAINT stock_movements_product_id_fkey
    FOREIGN KEY (product_id) REFERENCES public.inventory_products(id) ON DELETE RESTRICT;
END $$;

-- ── Self-check ──────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.admin_delete_audit_rows(text, text, uuid, text, text, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0163: admin_delete_audit_rows must be service-role only';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgname IN (
        'quote_audit_log_delete_guard', 'settings_audit_log_delete_guard', 'stock_movements_delete_guard',
        'audit_deletions_no_change')) <> 4 THEN
    RAISE EXCEPTION '0163: delete guards missing';
  END IF;
  IF (SELECT confdeltype FROM pg_constraint WHERE conname = 'stock_movements_product_id_fkey') <> 'r' THEN
    RAISE EXCEPTION '0163: stock_movements must RESTRICT part deletion';
  END IF;
END $$;

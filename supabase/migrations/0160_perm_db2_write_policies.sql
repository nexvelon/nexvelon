-- PERM-DB-2 — close the write side. PERM-DB-1 (0141–0151) made reads compose module
-- permission, site scope and ownership in the database; writes were left open. 36
-- policies on 33 tables let ANY signed-in account insert / update / delete regardless of
-- role (USING (true) / WITH CHECK (true)). Full list and rationale: docs/PERM_DB_2_STEP1.md.
--
-- Rule: every write checks the SAME permission the app's server action already checks,
-- so each role can do exactly what it could before — the database now enforces it against
-- a direct call too. No role's permissions change. A denied write fails (RLS error / 0
-- rows), it never returns a fake success (§2.8).
--   • Child tables follow their parent: the parent row must be visible AND the parent's
--     action permission held (e.g. a PO line needs what editing the PO needs).
--   • Audit / history tables are append-only for signed-in users: INSERT only where the
--     action itself is allowed; no UPDATE or DELETE (service role only — Admin's explicit
--     audit-delete tools run server-side and are recorded, see 0161).
--   • report_runs / report_deliveries are written only by the scheduled-report runner
--     (service role): no user writes.
--   • report_schedule_recipients: only the report's owner or an Admin may add one, and an
--     account whose email is outside the company domain needs an Admin (Jay, 2026-12-06).
--   • device_types has no app writes (seeded by migrations): read-only for users.
-- Reads are unchanged everywhere (pickup_slips / pickup_slip_lines had their reads only
-- through the open FOR ALL rule — an explicit SELECT keeps them as they are).
--
-- Data: no row of any table is inserted, updated or deleted. Policies and privileges only.

-- ── Helpers ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_any_perm(p_resource text, p_actions text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(p_actions) a WHERE public.nx_has_perm(p_resource, a))
$$;

-- The company's own mail domain (lib/email/address-config.ts: @nexvelonglobal.com).
CREATE OR REPLACE FUNCTION public.nx_is_company_profile(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p
                 WHERE p.id = p_user AND lower(coalesce(p.email, '')) LIKE '%@nexvelonglobal.com')
$$;

-- Owner of a saved report, or Admin (the app's requireManage).
CREATE OR REPLACE FUNCTION public.nx_manages_saved_report(p_report uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin()
      OR EXISTS (SELECT 1 FROM public.saved_reports r WHERE r.id = p_report AND r.owner_id = auth.uid())
$$;

REVOKE EXECUTE ON FUNCTION public.nx_any_perm(text, text[]), public.nx_is_company_profile(uuid),
  public.nx_manages_saved_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_any_perm(text, text[]), public.nx_is_company_profile(uuid),
  public.nx_manages_saved_report(uuid) TO authenticated, service_role;

-- ── Settings tables: Admin (app: requireAdmin) ───────────────────────────────
DROP POLICY IF EXISTS app_settings_write_authenticated ON public.app_settings;
CREATE POLICY app_settings_write_admin ON public.app_settings FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS inventory_categories_write_authenticated ON public.inventory_categories;
CREATE POLICY inventory_categories_write_admin ON public.inventory_categories FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS inventory_vocab_write_authenticated ON public.inventory_vocab;
CREATE POLICY inventory_vocab_write_admin ON public.inventory_vocab FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can write line_item_classifications" ON public.line_item_classifications;
CREATE POLICY line_item_classifications_write_admin ON public.line_item_classifications FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS manufacturers_write_authenticated ON public.manufacturers;
CREATE POLICY manufacturers_write_admin ON public.manufacturers FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users can write margin_tiers" ON public.margin_tiers;
CREATE POLICY margin_tiers_write_admin ON public.margin_tiers FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS stock_locations_write_authenticated ON public.stock_locations;
CREATE POLICY stock_locations_write_admin ON public.stock_locations FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- company_settings: Admin for most keys, settings:manage for theme / dashboard defaults.
DROP POLICY IF EXISTS company_settings_write_authenticated ON public.company_settings;
CREATE POLICY company_settings_write_manage ON public.company_settings FOR ALL TO authenticated
  USING (public.nx_has_perm('settings', 'manage')) WITH CHECK (public.nx_has_perm('settings', 'manage'));

-- device_types: no app writes.
DROP POLICY IF EXISTS device_types_all_authenticated ON public.device_types;
DROP POLICY IF EXISTS device_types_select_authenticated ON public.device_types;
CREATE POLICY device_types_select_authenticated ON public.device_types FOR SELECT TO authenticated USING (true);

-- cost_codes: financials:edit (app: cost-analysis-actions require("financials","edit")).
DROP POLICY IF EXISTS cost_codes_all_authenticated ON public.cost_codes;
DROP POLICY IF EXISTS cost_codes_select_authenticated ON public.cost_codes;
CREATE POLICY cost_codes_select_authenticated ON public.cost_codes FOR SELECT TO authenticated USING (true);
CREATE POLICY cost_codes_write_financials ON public.cost_codes FOR ALL TO authenticated
  USING (public.nx_has_perm('financials', 'edit')) WITH CHECK (public.nx_has_perm('financials', 'edit'));

-- ── Inventory ────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS inventory_products_write_authenticated ON public.inventory_products;
CREATE POLICY inventory_products_insert ON public.inventory_products FOR INSERT TO authenticated
  WITH CHECK (public.nx_has_perm('inventory', 'create'));
CREATE POLICY inventory_products_update ON public.inventory_products FOR UPDATE TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));
CREATE POLICY inventory_products_delete ON public.inventory_products FOR DELETE TO authenticated
  USING (public.nx_has_perm('inventory', 'delete'));

-- inventory_stock: receive / move / commit / count / RMA = inventory:edit; manual add and
-- unit delete = inventory:adjustStock; receipt reversal = inventory:reverseReceipt.
DROP POLICY IF EXISTS inventory_stock_write_authenticated ON public.inventory_stock;
CREATE POLICY inventory_stock_insert ON public.inventory_stock FOR INSERT TO authenticated
  WITH CHECK (public.nx_any_perm('inventory', ARRAY['edit', 'adjustStock']));
CREATE POLICY inventory_stock_update ON public.inventory_stock FOR UPDATE TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));
CREATE POLICY inventory_stock_delete ON public.inventory_stock FOR DELETE TO authenticated
  USING (public.nx_any_perm('inventory', ARRAY['edit', 'adjustStock', 'reverseReceipt']));

DROP POLICY IF EXISTS inventory_count_sessions_all_authenticated ON public.inventory_count_sessions;
CREATE POLICY inventory_count_sessions_write ON public.inventory_count_sessions FOR ALL TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));
DROP POLICY IF EXISTS inventory_count_lines_all_authenticated ON public.inventory_count_lines;
CREATE POLICY inventory_count_lines_write ON public.inventory_count_lines FOR ALL TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));

-- pickup slips: reads stay open (as today); writes inventory:edit.
DROP POLICY IF EXISTS "authenticated users manage pickup_slips" ON public.pickup_slips;
CREATE POLICY pickup_slips_select ON public.pickup_slips FOR SELECT TO authenticated USING (true);
CREATE POLICY pickup_slips_write ON public.pickup_slips FOR ALL TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));
DROP POLICY IF EXISTS "authenticated users manage pickup_slip_lines" ON public.pickup_slip_lines;
CREATE POLICY pickup_slip_lines_select ON public.pickup_slip_lines FOR SELECT TO authenticated USING (true);
CREATE POLICY pickup_slip_lines_write ON public.pickup_slip_lines FOR ALL TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));

-- PO lines follow the PO: the parent must be visible (its own RLS) AND the caller holds a
-- PO write cell (create / edit, or reverseReceipt for the received-qty reset).
DROP POLICY IF EXISTS purchase_order_lines_write_authenticated ON public.purchase_order_lines;
CREATE POLICY purchase_order_lines_write ON public.purchase_order_lines FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.id = purchase_order_id)
         AND public.nx_any_perm('inventory', ARRAY['create', 'edit', 'reverseReceipt']))
  WITH CHECK (EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.id = purchase_order_id)
              AND public.nx_any_perm('inventory', ARRAY['create', 'edit', 'reverseReceipt']));

-- ── Financials ───────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS bill_payments_all_authenticated ON public.bill_payments;
CREATE POLICY bill_payments_write ON public.bill_payments FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vendor_bills b WHERE b.id = bill_id)
         AND public.nx_has_perm('financials', 'edit'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.vendor_bills b WHERE b.id = bill_id)
              AND public.nx_has_perm('financials', 'edit'));

-- ── Subcontractors and vendors ───────────────────────────────────────────────
DROP POLICY IF EXISTS subcontractors_all_authenticated ON public.subcontractors;
CREATE POLICY subcontractors_insert ON public.subcontractors FOR INSERT TO authenticated
  WITH CHECK (public.nx_has_perm('subcontractors', 'create'));
CREATE POLICY subcontractors_update ON public.subcontractors FOR UPDATE TO authenticated
  USING (public.nx_has_perm('subcontractors', 'edit')) WITH CHECK (public.nx_has_perm('subcontractors', 'edit'));
CREATE POLICY subcontractors_delete ON public.subcontractors FOR DELETE TO authenticated
  USING (public.nx_has_perm('subcontractors', 'delete'));

DROP POLICY IF EXISTS subcontractor_compliance_docs_all_authenticated ON public.subcontractor_compliance_docs;
CREATE POLICY subcontractor_compliance_docs_write ON public.subcontractor_compliance_docs FOR ALL TO authenticated
  USING (public.nx_has_perm('subcontractors', 'edit')) WITH CHECK (public.nx_has_perm('subcontractors', 'edit'));

-- vendors: the app gates vendor writes on the INVENTORY cells (unchanged here).
DROP POLICY IF EXISTS vendors_write_authenticated ON public.vendors;
CREATE POLICY vendors_insert ON public.vendors FOR INSERT TO authenticated
  WITH CHECK (public.nx_has_perm('inventory', 'create'));
CREATE POLICY vendors_update ON public.vendors FOR UPDATE TO authenticated
  USING (public.nx_has_perm('inventory', 'edit')) WITH CHECK (public.nx_has_perm('inventory', 'edit'));
CREATE POLICY vendors_delete ON public.vendors FOR DELETE TO authenticated
  USING (public.nx_has_perm('inventory', 'delete'));

-- ── Scheduling: tech availability and certifications (scheduling:edit) ───────
DROP POLICY IF EXISTS tech_absences_all_authenticated ON public.tech_absences;
CREATE POLICY tech_absences_write ON public.tech_absences FOR ALL TO authenticated
  USING (public.nx_has_perm('scheduling', 'edit')) WITH CHECK (public.nx_has_perm('scheduling', 'edit'));
DROP POLICY IF EXISTS tech_certifications_all_authenticated ON public.tech_certifications;
CREATE POLICY tech_certifications_write ON public.tech_certifications FOR ALL TO authenticated
  USING (public.nx_has_perm('scheduling', 'edit')) WITH CHECK (public.nx_has_perm('scheduling', 'edit'));
DROP POLICY IF EXISTS tech_working_hours_all_authenticated ON public.tech_working_hours;
CREATE POLICY tech_working_hours_write ON public.tech_working_hours FOR ALL TO authenticated
  USING (public.nx_has_perm('scheduling', 'edit')) WITH CHECK (public.nx_has_perm('scheduling', 'edit'));

-- ── Projects: baseline tasks follow the baseline (project visible + projects:edit) ──
DROP POLICY IF EXISTS schedule_baseline_tasks_all_authenticated ON public.schedule_baseline_tasks;
CREATE POLICY schedule_baseline_tasks_write ON public.schedule_baseline_tasks FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.schedule_baselines b WHERE b.id = baseline_id)
         AND public.nx_has_perm('projects', 'edit'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.schedule_baselines b WHERE b.id = baseline_id)
              AND public.nx_has_perm('projects', 'edit'));

-- ── Reports ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS saved_reports_all_authenticated ON public.saved_reports;
CREATE POLICY saved_reports_insert ON public.saved_reports FOR INSERT TO authenticated
  WITH CHECK (public.nx_has_perm('reports', 'view') AND owner_id = auth.uid());
CREATE POLICY saved_reports_update ON public.saved_reports FOR UPDATE TO authenticated
  USING (public.is_admin() OR owner_id = auth.uid())
  WITH CHECK (public.is_admin() OR owner_id = auth.uid());
CREATE POLICY saved_reports_delete ON public.saved_reports FOR DELETE TO authenticated
  USING (public.is_admin() OR owner_id = auth.uid());

DROP POLICY IF EXISTS report_schedules_all_authenticated ON public.report_schedules;
CREATE POLICY report_schedules_write ON public.report_schedules FOR ALL TO authenticated
  USING (public.nx_manages_saved_report(saved_report_id))
  WITH CHECK (public.nx_manages_saved_report(saved_report_id));

-- Recipients: owner of the schedule's report or Admin; an outside-domain account needs Admin.
DROP POLICY IF EXISTS report_schedule_recipients_all_authenticated ON public.report_schedule_recipients;
CREATE POLICY report_schedule_recipients_insert ON public.report_schedule_recipients FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.report_schedules s
            WHERE s.id = schedule_id AND public.nx_manages_saved_report(s.saved_report_id))
    AND (public.is_admin() OR public.nx_is_company_profile(user_id))
  );
CREATE POLICY report_schedule_recipients_update ON public.report_schedule_recipients FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.report_schedules s
                 WHERE s.id = schedule_id AND public.nx_manages_saved_report(s.saved_report_id)))
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.report_schedules s
            WHERE s.id = schedule_id AND public.nx_manages_saved_report(s.saved_report_id))
    AND (public.is_admin() OR public.nx_is_company_profile(user_id))
  );
CREATE POLICY report_schedule_recipients_delete ON public.report_schedule_recipients FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.report_schedules s
                 WHERE s.id = schedule_id AND public.nx_manages_saved_report(s.saved_report_id)));

-- Runs / deliveries: the runner (service role) only.
DROP POLICY IF EXISTS report_runs_all_authenticated ON public.report_runs;
DROP POLICY IF EXISTS report_deliveries_all_authenticated ON public.report_deliveries;

-- ── Audit / history: append-only for signed-in users ─────────────────────────
DROP POLICY IF EXISTS permission_audit_insert_authenticated ON public.permission_audit;
CREATE POLICY permission_audit_insert_admin ON public.permission_audit FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS quote_audit_log_delete_authenticated ON public.quote_audit_log;

DROP POLICY IF EXISTS settings_audit_log_delete_authenticated ON public.settings_audit_log;
DROP POLICY IF EXISTS settings_audit_log_insert_authenticated ON public.settings_audit_log;
CREATE POLICY settings_audit_log_insert ON public.settings_audit_log FOR INSERT TO authenticated
  WITH CHECK (public.nx_has_perm('settings', 'manage'));

DROP POLICY IF EXISTS stock_movements_delete_authenticated ON public.stock_movements;
DROP POLICY IF EXISTS stock_movements_insert_authenticated ON public.stock_movements;
CREATE POLICY stock_movements_insert ON public.stock_movements FOR INSERT TO authenticated
  WITH CHECK (public.nx_any_perm('inventory', ARRAY['edit', 'adjustStock', 'reverseReceipt']));

REVOKE UPDATE, DELETE, TRUNCATE ON public.permission_audit, public.quote_audit_log,
  public.settings_audit_log, public.stock_movements FROM PUBLIC, anon, authenticated;

-- ── Self-check: no unconditional write rule left for signed-in users ─────────
DO $chk$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_bad
  FROM pg_policies
  WHERE schemaname = 'public' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    AND ('authenticated' = ANY (roles) OR 'public' = ANY (roles))
    AND (coalesce(qual, '') ~* '^\(?\s*true\s*\)?$' OR coalesce(with_check, '') ~* '^\(?\s*true\s*\)?$');
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'PERM-DB-2: unconditional write rules remain: %', v_bad; END IF;

  IF has_table_privilege('authenticated', 'public.quote_audit_log', 'DELETE')
     OR has_table_privilege('authenticated', 'public.settings_audit_log', 'DELETE')
     OR has_table_privilege('authenticated', 'public.stock_movements', 'DELETE')
     OR has_table_privilege('authenticated', 'public.permission_audit', 'DELETE') THEN
    RAISE EXCEPTION 'PERM-DB-2: an audit table is still deletable by signed-in users';
  END IF;
END $chk$;

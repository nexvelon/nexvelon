-- 0151_module_gate_before_scope.sql
-- PERM-GRANULAR-1 (1a) — the module permission gates BEFORE the scope level, in the
-- database as well as the app.
--
-- THE HOLE: every read rule tested scope only (site / owner / records level), never
-- the module permission. The app refused a module without `<module>:view`, but a
-- direct REST call with the user's own session returned whatever scope allowed.
-- Proven live (rolled back): Warehouse with quotes:view DENIED, at company-wide,
-- read 11 of 11 quotes.
--
-- THE FIX: each module's records, and the child tables that inherit from them, now
-- also require `<module>:view` via nx_has_perm (same precedence as everywhere: an
-- active deny override wins, then a grant, then the role baseline; Admin always).
--
--   quotes            quotes + quote_portal_sends / recipients / acceptances, quote
--                     attachments and activity (via nx_can_see_quote)
--   projects          projects and every project child: jobs, tasks, deficiencies,
--                     commissioning, cost centers, line items, labour, site logs,
--                     bonds, warranties, schedule milestones/baselines, assignments,
--                     sub agreements on a project (via nx_can_see_project & co.)
--   financials        invoices (+ lines, payments, deposit applications), project
--                     deposits, holdback releases, vendor bills, margin snapshots
--   purchaseOrders    purchase_orders
--   rmas              rmas, rma_lines
--   devices           devices, device_floors
--   scheduling        schedule_jobs (+ assignments, audit)
--   clients           service contracts (+ lines, invoices, credits, late fees) —
--                     the Service Contracts module is governed by `clients` (NAV-1)
--
-- NOT GATED, ON PURPOSE: clients, sites, contacts, attachment folders. Every module
-- shows a record's client and site as context (a Subcontractor's schedule shows
-- the site name, and Subcontractor holds no clients:view), so gating them would
-- take names off other modules' pages. Their rows stay governed by scope (SCOPE-1/4).
-- Inventory, vendors and subcontractors have no scope at all (global, by design)
-- and are not touched here.
--
-- Both the SELECT rule and the FOR ALL write rule of each table get the gate:
-- PERMISSIVE rules are OR'ed, so a gate on SELECT alone would be bypassed by the
-- write rule (which also covers SELECT).
--
-- WHAT THIS CHANGES FOR PEOPLE TODAY: nothing a module page shows (the app already
-- required <module>:view there). Only cross-module glimpses of a record whose module
-- the person lacks disappear (e.g. a job page's invoice list for someone without
-- financials:view). Proven against every live user before applying (see
-- supabase/tests/perm_granular_1_module_gate_check.sql). Writes no rows; alters no
-- table; no permission row changes.

-- ── The gate ────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_module_view(p_resource text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_has_perm(p_resource, 'view')
$$;
REVOKE EXECUTE ON FUNCTION public.nx_module_view(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_module_view(text) TO authenticated, service_role;

-- ── Per-record checks (bodies unchanged; the gate is ANDed in front) ────────────
CREATE OR REPLACE FUNCTION public.nx_can_see_quote(p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('quotes') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.quotes q
    WHERE q.id = p_quote AND q.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR q.owner_id = auth.uid())
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR pr.pm_user_id = auth.uid() OR pr.created_by = auth.uid())
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_project_child_visible(p_project uuid, p_creator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR (
    public.nx_project_on_my_sites(p_project)
    AND (public.nx_sees_all_on_sites() OR p_creator = auth.uid() OR public.nx_mine_project(p_project))
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.project_jobs j
    WHERE j.id = p_job AND public.nx_project_child_visible(j.project_id, j.created_by)
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_cost_center(p_cc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.project_cost_centers c WHERE c.id = p_cc AND public.nx_can_see_project(c.project_id)
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_site_log(p_log uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.site_logs l WHERE l.id = p_log AND public.nx_can_see_project(l.project_id)
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_commissioning_run_on_my_sites(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('projects') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r WHERE r.id = p_run AND public.nx_project_on_my_sites(r.project_id)
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_invoice(p_invoice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('financials') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.invoices i
    WHERE i.id = p_invoice
      AND ((i.site_id IS NOT NULL AND i.site_id IN (SELECT public.nx_visible_site_ids()))
        OR (i.project_id IS NOT NULL AND public.nx_project_on_my_sites(i.project_id)))
      AND (public.nx_sees_all_on_sites() OR i.created_by = auth.uid()
        OR (i.project_id IS NOT NULL AND public.nx_mine_project(i.project_id)))
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_schedule_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('scheduling') AND (public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.schedule_jobs j
    WHERE j.id = p_job
      AND (
        (j.site_id IS NULL AND j.project_id IS NULL AND j.client_id IS NULL)
        OR (
          ((j.site_id IS NOT NULL AND j.site_id IN (SELECT public.nx_visible_site_ids()))
            OR (j.project_id IS NOT NULL AND public.nx_project_on_my_sites(j.project_id)))
          AND (public.nx_sees_all_on_sites() OR j.created_by = auth.uid()
            OR (j.project_id IS NOT NULL AND public.nx_mine_project(j.project_id)))
        )
      )
  ))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_contract(p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_module_view('clients') AND (public.nx_sees_all_contracts() OR EXISTS (
    SELECT 1 FROM public.service_contracts c
    WHERE c.id = p_contract
      AND ((c.sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
           OR c.id IN (SELECT public.nx_visible_contract_ids()))))
$$;

-- nx_can_see_entity (attachments, activity, email log): the device / floor / PO / RMA
-- branches test those records inline, so they get the gate here; every other
-- branch calls a per-record check above and inherits it.
CREATE OR REPLACE FUNCTION public.nx_can_see_entity(p_type text, p_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := public.nx_try_uuid(p_id);
BEGIN
  IF public.is_admin() THEN RETURN true; END IF;
  CASE p_type
    WHEN 'client' THEN RETURN public.nx_can_see_client(u);
    WHEN 'site' THEN RETURN public.nx_can_see_site(u);
    WHEN 'contact' THEN RETURN EXISTS (
      SELECT 1 FROM public.contacts c WHERE c.id = u
        AND ((c.site_id IS NOT NULL AND public.nx_can_see_site(c.site_id))
          OR (c.site_id IS NULL AND c.client_id IS NOT NULL AND public.nx_can_see_client(c.client_id))));
    WHEN 'quote', 'quote_drawing' THEN RETURN public.nx_can_see_quote(p_id);
    WHEN 'project' THEN RETURN public.nx_can_see_project(u);
    WHEN 'job' THEN RETURN public.nx_can_see_job(u);
    WHEN 'job_task' THEN RETURN EXISTS (SELECT 1 FROM public.job_tasks t WHERE t.id = u AND public.nx_project_child_visible(t.project_id, t.created_by));
    WHEN 'deficiency' THEN RETURN EXISTS (SELECT 1 FROM public.job_deficiencies d WHERE d.id = u AND public.nx_project_child_visible(d.project_id, d.created_by));
    WHEN 'commissioning_item' THEN RETURN EXISTS (SELECT 1 FROM public.commissioning_items i WHERE i.id = u AND public.nx_commissioning_run_on_my_sites(i.run_id));
    WHEN 'site_log' THEN RETURN public.nx_can_see_site_log(u);
    WHEN 'project_bond' THEN RETURN EXISTS (SELECT 1 FROM public.project_bonds b WHERE b.id = u AND public.nx_can_see_project(b.project_id));
    WHEN 'folder' THEN RETURN EXISTS (SELECT 1 FROM public.attachment_folders f WHERE f.id = u AND public.nx_can_see_site(f.site_id));
    WHEN 'invoice' THEN RETURN public.nx_can_see_invoice(u);
    WHEN 'service_contract' THEN RETURN public.nx_can_see_contract(u);
    WHEN 'device' THEN RETURN public.nx_module_view('devices') AND EXISTS (
      SELECT 1 FROM public.devices d WHERE d.id = u AND public.nx_can_see_site(d.site_id)
        AND (public.nx_sees_all_on_sites() OR d.created_by = auth.uid()));
    WHEN 'device_floor' THEN RETURN public.nx_module_view('devices') AND EXISTS (
      SELECT 1 FROM public.device_floors f WHERE f.id = u AND public.nx_can_see_site(f.site_id));
    WHEN 'purchase_order' THEN RETURN public.nx_module_view('purchaseOrders') AND EXISTS (
      SELECT 1 FROM public.purchase_orders po WHERE po.id = u
        AND ((po.project_id IS NULL AND po.site_id IS NULL)
          OR (po.project_id IS NOT NULL AND public.nx_project_on_my_sites(po.project_id))
          OR (po.project_id IS NULL AND public.nx_can_see_site(po.site_id)))
        AND (public.nx_sees_all_on_sites() OR po.created_by = auth.uid()
          OR (po.project_id IS NOT NULL AND public.nx_mine_project(po.project_id))));
    WHEN 'rma' THEN RETURN public.nx_module_view('rmas') AND EXISTS (
      SELECT 1 FROM public.rmas r WHERE r.id = u AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid()));
    WHEN 'attachment' THEN RETURN true;
    WHEN 'inventory', 'inventory_product', 'product', 'product_image', 'stock_movement', 'pickup_slip',
         'vendor', 'subcontractor', 'subcontractor_compliance', 'subcontractor_doc',
         'tech_certification', 'saved_report', 'ui_theme', 'balance_snapshot' THEN RETURN true;
    ELSE RETURN false;
  END CASE;
END $$;

-- ── Tables whose rules test the record inline ───────────────────────────────────
-- quotes
DROP POLICY quotes_scope_select ON public.quotes;
DROP POLICY quotes_scope_write ON public.quotes;
CREATE POLICY quotes_scope_select ON public.quotes FOR SELECT TO authenticated
  USING (public.nx_module_view('quotes') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR owner_id = auth.uid()));
CREATE POLICY quotes_scope_write ON public.quotes FOR ALL TO authenticated
  USING (public.nx_module_view('quotes') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR owner_id = auth.uid()))
  WITH CHECK (public.nx_module_view('quotes') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR owner_id = auth.uid()));

-- projects
DROP POLICY projects_scope_select ON public.projects;
DROP POLICY projects_scope_write ON public.projects;
CREATE POLICY projects_scope_select ON public.projects FOR SELECT TO authenticated
  USING (public.nx_module_view('projects') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR pm_user_id = auth.uid() OR created_by = auth.uid()));
CREATE POLICY projects_scope_write ON public.projects FOR ALL TO authenticated
  USING (public.nx_module_view('projects') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR pm_user_id = auth.uid() OR created_by = auth.uid()))
  WITH CHECK (public.nx_module_view('projects') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR pm_user_id = auth.uid() OR created_by = auth.uid()));

-- purchase orders
DROP POLICY purchase_orders_scope_select ON public.purchase_orders;
DROP POLICY purchase_orders_scope_write ON public.purchase_orders;
CREATE POLICY purchase_orders_scope_select ON public.purchase_orders FOR SELECT TO authenticated
  USING (public.nx_module_view('purchaseOrders') AND (public.is_admin() OR (
    ((project_id IS NULL AND site_id IS NULL)
      OR (project_id IS NOT NULL AND public.nx_project_on_my_sites(project_id))
      OR (project_id IS NULL AND public.nx_can_see_site(site_id)))
    AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()
      OR (project_id IS NOT NULL AND public.nx_mine_project(project_id))))));
CREATE POLICY purchase_orders_scope_write ON public.purchase_orders FOR ALL TO authenticated
  USING (public.nx_module_view('purchaseOrders') AND (public.is_admin() OR (
    ((project_id IS NULL AND site_id IS NULL)
      OR (project_id IS NOT NULL AND public.nx_project_on_my_sites(project_id))
      OR (project_id IS NULL AND public.nx_can_see_site(site_id)))
    AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()
      OR (project_id IS NOT NULL AND public.nx_mine_project(project_id))))))
  WITH CHECK (public.nx_module_view('purchaseOrders') AND (public.is_admin() OR (
    ((project_id IS NULL AND site_id IS NULL)
      OR (project_id IS NOT NULL AND public.nx_project_on_my_sites(project_id))
      OR (project_id IS NULL AND public.nx_can_see_site(site_id)))
    AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()
      OR (project_id IS NOT NULL AND public.nx_mine_project(project_id))))));

-- RMAs
DROP POLICY rmas_scope_select ON public.rmas;
DROP POLICY rmas_scope_write ON public.rmas;
CREATE POLICY rmas_scope_select ON public.rmas FOR SELECT TO authenticated
  USING (public.nx_module_view('rmas') AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()));
CREATE POLICY rmas_scope_write ON public.rmas FOR ALL TO authenticated
  USING (public.nx_module_view('rmas') AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()))
  WITH CHECK (public.nx_module_view('rmas') AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()));

DROP POLICY rma_lines_scope_select ON public.rma_lines;
DROP POLICY rma_lines_scope_write ON public.rma_lines;
CREATE POLICY rma_lines_scope_select ON public.rma_lines FOR SELECT TO authenticated
  USING (public.nx_module_view('rmas') AND EXISTS (SELECT 1 FROM public.rmas r
    WHERE r.id = rma_lines.rma_id AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid())));
CREATE POLICY rma_lines_scope_write ON public.rma_lines FOR ALL TO authenticated
  USING (public.nx_module_view('rmas') AND EXISTS (SELECT 1 FROM public.rmas r
    WHERE r.id = rma_lines.rma_id AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid())))
  WITH CHECK (public.nx_module_view('rmas') AND EXISTS (SELECT 1 FROM public.rmas r
    WHERE r.id = rma_lines.rma_id AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid())));

-- devices
DROP POLICY devices_scope_select ON public.devices;
DROP POLICY devices_scope_write ON public.devices;
CREATE POLICY devices_scope_select ON public.devices FOR SELECT TO authenticated
  USING (public.nx_module_view('devices') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()));
CREATE POLICY devices_scope_write ON public.devices FOR ALL TO authenticated
  USING (public.nx_module_view('devices') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()))
  WITH CHECK (public.nx_module_view('devices') AND public.nx_can_see_site(site_id)
         AND (public.nx_sees_all_on_sites() OR created_by = auth.uid()));

DROP POLICY device_floors_scope_select ON public.device_floors;
DROP POLICY device_floors_scope_write ON public.device_floors;
CREATE POLICY device_floors_scope_select ON public.device_floors FOR SELECT TO authenticated
  USING (public.nx_module_view('devices') AND public.nx_can_see_site(site_id));
CREATE POLICY device_floors_scope_write ON public.device_floors FOR ALL TO authenticated
  USING (public.nx_module_view('devices') AND public.nx_can_see_site(site_id))
  WITH CHECK (public.nx_module_view('devices') AND public.nx_can_see_site(site_id));

-- Financial records that hang off a project: they already require the project
-- (projects:view, via nx_can_see_project); they are Financials-module records, so
-- they also require financials:view. Vendor bills with no project were readable by
-- every signed-in user; now only by those who hold financials:view.
DROP POLICY project_deposits_scope_select ON public.project_deposits;
DROP POLICY project_deposits_scope_write ON public.project_deposits;
CREATE POLICY project_deposits_scope_select ON public.project_deposits FOR SELECT TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));
CREATE POLICY project_deposits_scope_write ON public.project_deposits FOR ALL TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id))
  WITH CHECK (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));

DROP POLICY holdback_releases_scope_select ON public.holdback_releases;
DROP POLICY holdback_releases_scope_write ON public.holdback_releases;
CREATE POLICY holdback_releases_scope_select ON public.holdback_releases FOR SELECT TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));
CREATE POLICY holdback_releases_scope_write ON public.holdback_releases FOR ALL TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id))
  WITH CHECK (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));

DROP POLICY margin_snapshots_scope_select ON public.margin_snapshots;
DROP POLICY margin_snapshots_scope_write ON public.margin_snapshots;
CREATE POLICY margin_snapshots_scope_select ON public.margin_snapshots FOR SELECT TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));
CREATE POLICY margin_snapshots_scope_write ON public.margin_snapshots FOR ALL TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project(project_id))
  WITH CHECK (public.nx_module_view('financials') AND public.nx_can_see_project(project_id));

DROP POLICY vendor_bills_scope_select ON public.vendor_bills;
DROP POLICY vendor_bills_scope_write ON public.vendor_bills;
CREATE POLICY vendor_bills_scope_select ON public.vendor_bills FOR SELECT TO authenticated
  USING (public.nx_module_view('financials') AND (project_id IS NULL OR public.nx_can_see_project(project_id)));
CREATE POLICY vendor_bills_scope_write ON public.vendor_bills FOR ALL TO authenticated
  USING (public.nx_module_view('financials') AND (project_id IS NULL OR public.nx_can_see_project(project_id)))
  WITH CHECK (public.nx_module_view('financials') AND (project_id IS NULL OR public.nx_can_see_project(project_id)));

-- service contracts (module = clients; the seller / share / switch rules unchanged)
DROP POLICY service_contracts_scope_select ON public.service_contracts;
DROP POLICY service_contracts_scope_update ON public.service_contracts;
DROP POLICY service_contracts_scope_delete ON public.service_contracts;
CREATE POLICY service_contracts_scope_select ON public.service_contracts FOR SELECT TO authenticated
  USING (public.nx_module_view('clients') AND (public.nx_sees_all_contracts()
    OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids())));
CREATE POLICY service_contracts_scope_update ON public.service_contracts FOR UPDATE TO authenticated
  USING (public.is_admin() OR (public.nx_module_view('clients') AND public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts() OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))))
  WITH CHECK (public.is_admin() OR (public.nx_module_view('clients') AND public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts() OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))));
CREATE POLICY service_contracts_scope_delete ON public.service_contracts FOR DELETE TO authenticated
  USING (public.is_admin() OR (public.nx_module_view('clients') AND public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts() OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))));

-- ── Self-check: every gated rule and check now carries its gate ─────────────────
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO missing
  FROM pg_policies
  WHERE schemaname = 'public'
    AND policyname IN (
      'quotes_scope_select','quotes_scope_write','projects_scope_select','projects_scope_write',
      'purchase_orders_scope_select','purchase_orders_scope_write','rmas_scope_select','rmas_scope_write',
      'rma_lines_scope_select','rma_lines_scope_write','devices_scope_select','devices_scope_write',
      'device_floors_scope_select','device_floors_scope_write','project_deposits_scope_select',
      'project_deposits_scope_write','holdback_releases_scope_select','holdback_releases_scope_write',
      'margin_snapshots_scope_select','margin_snapshots_scope_write','vendor_bills_scope_select',
      'vendor_bills_scope_write','service_contracts_scope_select','service_contracts_scope_update',
      'service_contracts_scope_delete')
    AND coalesce(qual, '') !~ 'nx_module_view';
  IF missing IS NOT NULL THEN RAISE EXCEPTION '0151: rules without the module gate: %', missing; END IF;

  SELECT string_agg(p.proname, ', ') INTO missing
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('nx_can_see_quote','nx_can_see_project','nx_project_child_visible','nx_can_see_job',
      'nx_can_see_cost_center','nx_can_see_site_log','nx_commissioning_run_on_my_sites',
      'nx_can_see_invoice','nx_can_see_schedule_job','nx_can_see_contract')
    AND p.prosrc !~ 'nx_module_view';
  IF missing IS NOT NULL THEN RAISE EXCEPTION '0151: checks without the module gate: %', missing; END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'quotes') <> 2 THEN
    RAISE EXCEPTION '0151: quotes should have exactly its two scope rules';
  END IF;
END $$;

-- 0149_scope5_company_wide.sql
-- SCOPE-5 — a company-wide level for back-office roles, and a separate switch for
-- service contracts. Design and findings: docs/SCOPE5_COMPANY_WIDE.md.
--
-- THE LEVEL, now three steps, resolved in ONE place (nx_record_level):
--   own      — records they own (default for every non-Admin; unchanged)
--   sites    — every record on sites they hold          records:viewAll   (SCOPE-2, unchanged)
--   company  — every record, no site requirement        records:viewCompany (NEW)
-- If both cells are held, company wins. Same precedence as every permission
-- (an active deny override wins, then a grant, then the role baseline), via
-- nx_has_perm. Admin is always "all".
--
-- THE CONTRACT SWITCH, separate on purpose:          records:viewAllContracts (NEW)
-- Service contracts stay visible only to Admin, the seller, explicit shares, and
-- now whoever holds this switch. Company-wide does NOT reveal a contract.
--
-- HOW THE LEVEL REACHES EVERY RECORD: every per-record check already starts with
-- "public.is_admin() OR …". Those checks now start "public.nx_sees_company_wide()
-- OR …" (which includes Admin), so company-wide passes them exactly as Admin
-- does — except nx_can_see_contract and the service_contracts policies, which do
-- not (they take the contract switch instead). nx_can_see_entity keeps is_admin()
-- at the top because it routes to nx_can_see_contract for contracts; its other
-- branches call the per-record checks below.
--
-- WHAT THIS MODIFIES: functions and the three service_contracts policies. No
-- table is altered and NO ROW is written: no role is given either new cell, so
-- every role's level is exactly what it was. Admin needs no matrix rows (Admin is
-- "all" by role, the same way requireAdmin works). Jay grants the new cells from
-- Users & Permissions; each grant is a permission_audit row (existing editors).

BEGIN;

-- ── The ONE resolver ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_record_level()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.is_admin() THEN 'all'
    WHEN public.nx_app_role() IS NULL THEN 'none'
    WHEN public.nx_has_perm('records', 'viewCompany') THEN 'company'
    WHEN public.nx_has_perm('records', 'viewAll') THEN 'sites'
    ELSE 'own'
  END
$$;

-- SCOPE-2's question, now answered by the resolver (company includes "all on my sites").
CREATE OR REPLACE FUNCTION public.nx_sees_all_on_sites()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_record_level() IN ('all', 'company', 'sites')
$$;

CREATE OR REPLACE FUNCTION public.nx_sees_company_wide()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_record_level() IN ('all', 'company')
$$;

-- Independent of the level.
CREATE OR REPLACE FUNCTION public.nx_sees_all_contracts()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR public.nx_has_perm('records', 'viewAllContracts')
$$;

GRANT EXECUTE ON FUNCTION public.nx_record_level(), public.nx_sees_company_wide(),
  public.nx_sees_all_contracts() TO authenticated, service_role;

-- ── Per-record checks: "Admin OR …" becomes "Admin or company-wide OR …" ────────
CREATE OR REPLACE FUNCTION public.nx_can_see_site(p_site uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide()
      OR (p_site IS NOT NULL AND p_site IN (SELECT public.nx_visible_site_ids()))
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_client(p_client uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide()
    OR EXISTS (
      SELECT 1 FROM public.sites s
      WHERE s.client_id = p_client AND s.id IN (SELECT public.nx_visible_site_ids())
    )
    OR (p_client IS NOT NULL AND p_client IN (SELECT public.nx_visible_client_ids()))
$$;

CREATE OR REPLACE FUNCTION public.nx_project_on_my_sites(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_project_child_visible(p_project uuid, p_creator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR (
    public.nx_project_on_my_sites(p_project)
    AND (public.nx_sees_all_on_sites() OR p_creator = auth.uid() OR public.nx_mine_project(p_project))
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR pr.pm_user_id = auth.uid() OR pr.created_by = auth.uid())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_quote(p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.quotes q
    WHERE q.id = p_quote AND q.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR q.owner_id = auth.uid())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.project_jobs j
    WHERE j.id = p_job AND public.nx_project_child_visible(j.project_id, j.created_by)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_commissioning_run(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r
    WHERE r.id = p_run AND public.nx_project_child_visible(r.project_id, r.created_by)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_commissioning_run_on_my_sites(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r WHERE r.id = p_run AND public.nx_project_on_my_sites(r.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_invoice(p_invoice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.invoices i
    WHERE i.id = p_invoice
      AND ((i.site_id IS NOT NULL AND i.site_id IN (SELECT public.nx_visible_site_ids()))
        OR (i.project_id IS NOT NULL AND public.nx_project_on_my_sites(i.project_id)))
      AND (public.nx_sees_all_on_sites() OR i.created_by = auth.uid()
        OR (i.project_id IS NOT NULL AND public.nx_mine_project(i.project_id)))
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_schedule_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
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
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_site_log(p_log uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.site_logs l WHERE l.id = p_log AND public.nx_can_see_project(l.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_cost_center(p_cc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_company_wide() OR EXISTS (
    SELECT 1 FROM public.project_cost_centers c WHERE c.id = p_cc AND public.nx_can_see_project(c.project_id)
  )
$$;

-- ── Service contracts: NOT the level — the switch ────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_can_see_contract(p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_sees_all_contracts() OR EXISTS (
    SELECT 1 FROM public.service_contracts c
    WHERE c.id = p_contract
      AND ((c.sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
           OR c.id IN (SELECT public.nx_visible_contract_ids())))
$$;

DROP POLICY IF EXISTS service_contracts_scope_select ON public.service_contracts;
CREATE POLICY service_contracts_scope_select ON public.service_contracts FOR SELECT TO authenticated
  USING (public.nx_sees_all_contracts()
    OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()));

DROP POLICY IF EXISTS service_contracts_scope_update ON public.service_contracts;
CREATE POLICY service_contracts_scope_update ON public.service_contracts FOR UPDATE TO authenticated
  USING (public.is_admin() OR (public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts()
    OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))))
  WITH CHECK (public.is_admin() OR (public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts()
    OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))));

DROP POLICY IF EXISTS service_contracts_scope_delete ON public.service_contracts;
CREATE POLICY service_contracts_scope_delete ON public.service_contracts FOR DELETE TO authenticated
  USING (public.is_admin() OR (public.nx_has_perm('financials', 'edit') AND (
    public.nx_sees_all_contracts()
    OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
    OR id IN (SELECT public.nx_visible_contract_ids()))));

-- ── Existence checks ────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.role_permission_matrix
             WHERE resource = 'records' AND action IN ('viewCompany', 'viewAllContracts')) THEN
    RAISE EXCEPTION 'SCOPE-5: a role already holds a new cell — this migration grants none';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'service_contracts'
      AND policyname IN ('service_contracts_scope_select','service_contracts_scope_update','service_contracts_scope_delete','service_contracts_scope_insert')) <> 4 THEN
    RAISE EXCEPTION 'SCOPE-5: service_contracts policies missing';
  END IF;
  IF position('nx_sees_company_wide' IN pg_get_functiondef('public.nx_can_see_contract(uuid)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'SCOPE-5: company-wide must not reveal service contracts';
  END IF;
END $$;

COMMIT;

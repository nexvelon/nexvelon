-- 0143_scope2_ownership.sql
-- SCOPE-2 — own records only. Design, Table A (who owns what) and Table B (every
-- surface): docs/SCOPE2_OWNERSHIP.md.
--
-- TWO RULES, BOTH APPLY. SCOPE-1 (0141) decides WHICH SITES a user holds. This
-- migration adds WHOSE RECORD it is: a non-Admin sees a record only if it is on a
-- site they hold AND it is theirs — unless their level is "all on my sites".
-- Ownership only narrows what site scope allows; it never widens it.
--
-- THE LEVEL (Jay's setting). records:viewAll in the permission matrix:
--   • absent  → OWN ONLY (the default for every non-Admin role — nobody but Admin
--               holds it after this migration);
--   • present → ALL ON MY SITES.
-- Set per role in Users & Permissions → Role Baselines, or per person with a
-- user override; both are read here, with the app's precedence (deny > grant >
-- role default). Admin always sees everything. Every change is audited by the
-- existing editors (permission_audit).
--
-- "YOURS", per record type (Table A; owner where one exists, else creator):
--   quote               owner_id
--   project             pm_user_id or created_by
--   service contract    created_by   (no "sold by" owner exists — see the doc)
--   invoice             created_by, or it's on your project
--   job (work order)    created_by, or it's on your project
--   task, deficiency    created_by, or it's on your project
--   commissioning run   created_by, or it's on your project
--   purchase order      created_by, or it's on your project
--   RMA                 created_by
--   device              created_by
--   schedule job        created_by, or it's on your project
--   commissioning ITEM  — carries neither: STOPPED, stays site-scoped only (doc).
-- Everything that hangs off one of these (quote portal rows, invoice lines and
-- payments, contract lines/invoices/credits/fees, project children, job lines,
-- schedule assignments/audit, attachments, activity, email log) follows its
-- parent through the same nx_can_see_* functions, so it narrows with it.
--
-- ALSO FIXED (found while building this; would have let anyone set their own
-- level): user_permission_overrides and user_grants let ANY signed-in user write
-- ANY row. Writes are now Admin-only; reads are your own rows or Admin. Both
-- tables are empty today.
--
-- WHAT THIS MODIFIES (tables with rows; reviewed by Jay before applying):
--   • role_permission_matrix (282 rows): +11 rows, Admin on the new `records`
--     resource. No other role is granted records:viewAll → own only everywhere.
--   • RLS functions used by the policies on quotes (11 rows), activity_log (98),
--     attachments (5) and the empty business tables; policies on job_tasks,
--     job_deficiencies, project_jobs, commissioning_runs, commissioning_items,
--     devices, purchase_orders, rmas, rma_lines, user_permission_overrides,
--     user_grants. No data row is changed.
-- NO OWNER IS BACKFILLED: no column is added; every rule uses a column the app
-- already fills. The 11 quotes already carry owner_id (11/11).

BEGIN;

-- ── The level ───────────────────────────────────────────────────────────────────
-- The caller's app role, normalized exactly like lib/auth/normalize-role.ts.
CREATE OR REPLACE FUNCTION public.nx_app_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p.role
    WHEN 'LeadTechnician' THEN 'Technician'
    WHEN 'Dispatcher' THEN 'ProjectManager'
    WHEN 'ClientPortal' THEN 'ViewOnly'
    ELSE p.role END
  FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'Active'
$$;

-- TRUE = "all on my sites" (or Admin). Same precedence as lib/permissions/resolve.ts:
-- an active deny override wins, then an active grant, then the role baseline.
CREATE OR REPLACE FUNCTION public.nx_sees_all_on_sites()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR (
    public.nx_app_role() IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.user_permission_overrides o
                    WHERE o.user_id = auth.uid() AND o.resource = 'records' AND o.action = 'viewAll'
                      AND o.state = 'denied' AND o.revoked_at IS NULL)
    AND (
      EXISTS (SELECT 1 FROM public.user_permission_overrides o
              WHERE o.user_id = auth.uid() AND o.resource = 'records' AND o.action = 'viewAll'
                AND o.state = 'granted' AND o.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.role_permission_matrix m
                 WHERE m.role = public.nx_app_role() AND m.resource = 'records' AND m.action = 'viewAll')
    )
  )
$$;

-- ── Site-only helpers (SCOPE-1's meaning, kept under a clear name) ──────────────
CREATE OR REPLACE FUNCTION public.nx_project_on_my_sites(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
  )
$$;

-- Is this project the caller's (ignores site; always combined with a site check)?
CREATE OR REPLACE FUNCTION public.nx_mine_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND (pr.pm_user_id = auth.uid() OR pr.created_by = auth.uid())
  )
$$;

-- A record under a project: on my sites, and (all-on-sites, or I created it, or the project is mine).
CREATE OR REPLACE FUNCTION public.nx_project_child_visible(p_project uuid, p_creator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR (
    public.nx_project_on_my_sites(p_project)
    AND (public.nx_sees_all_on_sites() OR p_creator = auth.uid() OR public.nx_mine_project(p_project))
  )
$$;

-- ── The per-object checks, now site AND ownership ───────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_can_see_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR pr.pm_user_id = auth.uid() OR pr.created_by = auth.uid())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_quote(p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.quotes q
    WHERE q.id = p_quote AND q.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR q.owner_id = auth.uid())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.project_jobs j
    WHERE j.id = p_job AND public.nx_project_child_visible(j.project_id, j.created_by)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_commissioning_run(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r
    WHERE r.id = p_run AND public.nx_project_child_visible(r.project_id, r.created_by)
  )
$$;

-- Commissioning ITEMS carry no owner or creator (Table A: STOPPED). They keep
-- SCOPE-1's site-only rule via this helper, unchanged in meaning.
CREATE OR REPLACE FUNCTION public.nx_commissioning_run_on_my_sites(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r WHERE r.id = p_run AND public.nx_project_on_my_sites(r.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_invoice(p_invoice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.invoices i
    WHERE i.id = p_invoice
      AND ((i.site_id IS NOT NULL AND i.site_id IN (SELECT public.nx_visible_site_ids()))
        OR (i.project_id IS NOT NULL AND public.nx_project_on_my_sites(i.project_id)))
      AND (public.nx_sees_all_on_sites() OR i.created_by = auth.uid()
        OR (i.project_id IS NOT NULL AND public.nx_mine_project(i.project_id)))
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_contract(p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.service_contracts c
    WHERE c.id = p_contract AND c.site_id IN (SELECT public.nx_visible_site_ids())
      AND (public.nx_sees_all_on_sites() OR c.created_by = auth.uid())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_schedule_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.schedule_jobs j
    WHERE j.id = p_job
      AND (
        -- internal jobs (no client, site or project) aren't site data and aren't
        -- anyone's work record; unchanged from SCOPE-1.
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

-- Polymorphic records (activity, attachments, email log) follow their host.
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
    WHEN 'device' THEN RETURN EXISTS (SELECT 1 FROM public.devices d WHERE d.id = u AND public.nx_can_see_site(d.site_id)
                                      AND (public.nx_sees_all_on_sites() OR d.created_by = auth.uid()));
    WHEN 'device_floor' THEN RETURN EXISTS (SELECT 1 FROM public.device_floors f WHERE f.id = u AND public.nx_can_see_site(f.site_id));
    WHEN 'purchase_order' THEN RETURN EXISTS (
      SELECT 1 FROM public.purchase_orders po WHERE po.id = u
        AND ((po.project_id IS NULL AND po.site_id IS NULL)
          OR (po.project_id IS NOT NULL AND public.nx_project_on_my_sites(po.project_id))
          OR (po.project_id IS NULL AND public.nx_can_see_site(po.site_id)))
        AND (public.nx_sees_all_on_sites() OR po.created_by = auth.uid()
          OR (po.project_id IS NOT NULL AND public.nx_mine_project(po.project_id))));
    WHEN 'rma' THEN RETURN EXISTS (SELECT 1 FROM public.rmas r WHERE r.id = u AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid()));
    WHEN 'attachment' THEN RETURN true;
    WHEN 'inventory', 'inventory_product', 'product', 'product_image', 'stock_movement', 'pickup_slip',
         'vendor', 'subcontractor', 'subcontractor_compliance', 'subcontractor_doc',
         'tech_certification', 'saved_report', 'ui_theme', 'balance_snapshot' THEN RETURN true;
    ELSE RETURN false;
  END CASE;
END $$;

GRANT EXECUTE ON FUNCTION public.nx_app_role(), public.nx_sees_all_on_sites(),
  public.nx_project_on_my_sites(uuid), public.nx_mine_project(uuid),
  public.nx_project_child_visible(uuid, uuid), public.nx_commissioning_run_on_my_sites(uuid)
  TO authenticated, service_role;

-- ── Policies whose predicate reads the table's own columns ──────────────────────
-- (Every other table already calls one of the functions above, so it narrows
-- with no policy change: quotes' children via nx_can_see_quote, etc.)
CREATE TEMP TABLE nx_scope2_policy (tbl text PRIMARY KEY, cmds text NOT NULL, pred text NOT NULL) ON COMMIT DROP;
INSERT INTO nx_scope2_policy (tbl, cmds, pred) VALUES
    ('quotes', 'select+all', 'public.nx_can_see_site(site_id) AND (public.nx_sees_all_on_sites() OR owner_id = auth.uid())'),
    ('projects', 'select+all', 'public.nx_can_see_site(site_id) AND (public.nx_sees_all_on_sites() OR pm_user_id = auth.uid() OR created_by = auth.uid())'),
    ('project_jobs', 'select+all', 'public.nx_project_child_visible(project_id, created_by)'),
    ('job_tasks', 'select+all', 'public.nx_project_child_visible(project_id, created_by)'),
    ('job_deficiencies', 'select+all', 'public.nx_project_child_visible(project_id, created_by)'),
    ('commissioning_runs', 'select+all', 'public.nx_project_child_visible(project_id, created_by)'),
    ('commissioning_items', 'select+all', 'public.nx_commissioning_run_on_my_sites(run_id)'),
    ('service_contracts', 'select+all', 'public.nx_can_see_site(site_id) AND (public.nx_sees_all_on_sites() OR created_by = auth.uid())'),
    ('invoices', 'select+all', 'public.nx_can_see_invoice(id)'),
    ('schedule_jobs', 'select+all', 'public.nx_can_see_schedule_job(id)'),
    ('devices', 'select+all', 'public.nx_can_see_site(site_id) AND (public.nx_sees_all_on_sites() OR created_by = auth.uid())'),
    ('purchase_orders', 'select+all', 'public.is_admin() OR (((project_id IS NULL AND site_id IS NULL) OR (project_id IS NOT NULL AND public.nx_project_on_my_sites(project_id)) OR (project_id IS NULL AND public.nx_can_see_site(site_id))) AND (public.nx_sees_all_on_sites() OR created_by = auth.uid() OR (project_id IS NOT NULL AND public.nx_mine_project(project_id))))'),
    ('rmas', 'select+all', 'public.nx_sees_all_on_sites() OR created_by = auth.uid()'),
    ('rma_lines', 'select+all', 'EXISTS (SELECT 1 FROM public.rmas r WHERE r.id = rma_id AND (public.nx_sees_all_on_sites() OR r.created_by = auth.uid()))');

DO $$
DECLARE r record; p record; c text;
BEGIN
  FOR p IN
    SELECT pol.tablename, pol.policyname FROM pg_policies pol
    WHERE pol.schemaname = 'public' AND 'authenticated' = ANY(pol.roles)
      AND pol.tablename IN (SELECT tbl FROM nx_scope2_policy)
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
  FOR r IN SELECT * FROM nx_scope2_policy LOOP
    FOREACH c IN ARRAY string_to_array(r.cmds, '+') LOOP
      CASE c
        WHEN 'select' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)', r.tbl || '_scope_select', r.tbl, r.pred);
        WHEN 'all' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (%s) WITH CHECK (%s)', r.tbl || '_scope_write', r.tbl, r.pred, r.pred);
      END CASE;
    END LOOP;
  END LOOP;
END $$;

-- ── The hole: anyone could write anyone's permission overrides / grants ─────────
DROP POLICY IF EXISTS user_permission_overrides_select_authenticated ON public.user_permission_overrides;
DROP POLICY IF EXISTS user_permission_overrides_write_authenticated ON public.user_permission_overrides;
CREATE POLICY user_permission_overrides_select_own_or_admin ON public.user_permission_overrides
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY user_permission_overrides_admin_write ON public.user_permission_overrides
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS user_grants_select_authenticated ON public.user_grants;
DROP POLICY IF EXISTS user_grants_write_authenticated ON public.user_grants;
CREATE POLICY user_grants_select_own_or_admin ON public.user_grants
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY user_grants_admin_write ON public.user_grants
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── The level as a matrix cell: Admin holds the new `records` resource ─────────
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT 'Admin', 'records', a
FROM unnest(ARRAY['view','create','edit','delete','approve','convert','viewMargin','viewInternal','viewCost','viewAll','manage']) a
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, 'Admin', 'records', a, 'role_baseline_grant', NULL, 'granted',
       'SCOPE-2 (migration 0143): records:viewAll is the "all on my sites" level; Admin holds every cell of the new resource. No other role is granted it, so every non-Admin is "own only".'
FROM unnest(ARRAY['view','create','edit','delete','approve','convert','viewMargin','viewInternal','viewCost','viewAll','manage']) a;

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_missing text; v_n int;
BEGIN
  SELECT string_agg(f, ', ') INTO v_missing FROM unnest(ARRAY[
    'nx_app_role','nx_sees_all_on_sites','nx_project_on_my_sites','nx_mine_project',
    'nx_project_child_visible','nx_commissioning_run_on_my_sites']) f
  WHERE NOT EXISTS (SELECT 1 FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace
                    WHERE n.nspname = 'public' AND pr.proname = f);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'SCOPE-2 check: functions missing: %', v_missing; END IF;
  SELECT string_agg(t.tbl, ', ') INTO v_missing FROM nx_scope2_policy t
  WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tbl
                    AND p.policyname = t.tbl || '_scope_select')
     OR EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tbl
                AND 'authenticated' = ANY(p.roles) AND (p.qual = 'true' OR p.with_check = 'true'));
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'SCOPE-2 check: tables not scoped: %', v_missing; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
             AND p.tablename IN ('user_permission_overrides', 'user_grants')
             AND (p.qual = 'true' OR p.with_check = 'true')) THEN
    RAISE EXCEPTION 'SCOPE-2 check: an override/grant table is still open';
  END IF;
  SELECT count(*) INTO v_n FROM public.role_permission_matrix WHERE resource = 'records';
  IF v_n <> 11 THEN RAISE EXCEPTION 'SCOPE-2 check: expected 11 records cells (Admin), found %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.role_permission_matrix;
  IF v_n <> 293 THEN RAISE EXCEPTION 'SCOPE-2 check: expected 293 matrix rows, found %', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse migration (NOT run; for reference) ────────────────────────────────
--   Re-run 0141's function bodies for nx_can_see_project/quote/job/commissioning_run/
--   invoice/contract/schedule_job/entity, recreate 0141's policies on the tables in
--   nx_scope2_policy (rmas/rma_lines back to their original open policy), drop the six
--   new functions, delete the 11 `records` matrix rows (with audit rows). Re-opening
--   user_permission_overrides / user_grants writes is NOT recommended.

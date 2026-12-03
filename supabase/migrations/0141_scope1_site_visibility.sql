-- 0141_scope1_site_visibility.sql
-- SCOPE-1 — per-site data visibility. Design and the full surface inventory:
-- docs/SCOPE1_SITE_VISIBILITY.md.
--
-- WHY RLS. Every business table's authenticated policy was USING (true): any signed-in
-- user could read every row, through the app OR directly through the API with their own
-- login token (the browser holds it). App-layer filtering alone would leave every row one
-- API call away. So the scope is enforced HERE, on every site-derived table, for reads and
-- writes. Every session-client read path (lists, details, search, dashboard counts and sums,
-- activity, reports, exports) is scoped by construction. Service-role paths are handled in
-- the app (see the design doc, 2d).
--
-- THE MODEL (Jay's, implemented as given):
--   • A user's visible sites = sites assigned to them directly ∪ sites assigned to their role.
--   • A client is visible only through ≥1 visible site under it.
--   • Admin (public.is_admin(): role Admin AND status Active) sees everything.
--   • A site-derived record with no site is Admin-only (fail closed). Exception: a contact with
--     no site is a client-level person, visible with its client.
--
-- WHAT THIS MODIFIES (existing tables with rows: reviewed and approved by Jay before applying):
--   • The authenticated RLS policies on 51 tables: dropped and replaced by scoped ones with
--     the SAME command set each table had (no table gains a command it didn't have).
--     activity_log: only its SELECT policy is replaced; its INSERT policy is kept.
--     The inert anon policies on client_invitations are left alone (SEC-3 removed anon's grant).
--   • role_permission_matrix: removes SalesRep clients:create and ProjectManager
--     quotes:approve (2f / 2g), with a permission_audit row each.
-- WHAT IT ADDS:
--   • site_assignments (+ §3 boilerplate), the nx_* visibility functions, and the backfill:
--     every existing site assigned to Jay (the active Admin), so nothing changes for him.
-- WHAT IT DOES NOT TOUCH: any data row of a business table, service_role's access (it bypasses
-- RLS), the quote / invite portals (token-scoped, service role), anon (no grants since SEC-3).

BEGIN;

-- ── site_assignments ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.site_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  -- Exactly one principal: a person, or a role name (profiles.role values; no CHECK on the
  -- list, §1: roles can grow).
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_assignments_one_principal_chk CHECK ((user_id IS NULL) <> (role IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS site_assignments_site_user_uniq
  ON public.site_assignments (site_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS site_assignments_site_role_uniq
  ON public.site_assignments (site_id, role) WHERE role IS NOT NULL;
CREATE INDEX IF NOT EXISTS site_assignments_user_idx ON public.site_assignments (user_id);
CREATE INDEX IF NOT EXISTS site_assignments_role_idx ON public.site_assignments (role);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_assignments TO service_role;
ALTER TABLE public.site_assignments ENABLE ROW LEVEL SECURITY;
-- Anyone signed in may read the grants that apply to THEM; Admin reads and manages all.
CREATE POLICY site_assignments_select_own_or_admin ON public.site_assignments FOR SELECT TO authenticated
  USING (public.is_admin() OR user_id = auth.uid()
         OR role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()));
CREATE POLICY site_assignments_admin_write ON public.site_assignments FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── The resolver: ONE definition of "visible" ───────────────────────────────────
-- SECURITY DEFINER so the checks can read the tables they protect without recursing into
-- their own RLS. search_path pinned. STABLE: evaluated once per statement where possible.

-- A user's visible site ids: direct grants ∪ grants to their role. Active users only.
CREATE OR REPLACE FUNCTION public.nx_visible_site_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT sa.site_id
  FROM public.site_assignments sa
  JOIN public.profiles p ON p.id = auth.uid() AND p.status = 'Active'
  WHERE sa.user_id = p.id OR sa.role = p.role
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_site(p_site uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin()
      OR (p_site IS NOT NULL AND p_site IN (SELECT public.nx_visible_site_ids()))
$$;

-- A client is visible through at least one visible site under it.
CREATE OR REPLACE FUNCTION public.nx_can_see_client(p_client uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.sites s
    WHERE s.client_id = p_client AND s.id IN (SELECT public.nx_visible_site_ids())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.projects pr
    WHERE pr.id = p_project AND pr.site_id IN (SELECT public.nx_visible_site_ids())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_quote(p_quote text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.quotes q
    WHERE q.id = p_quote AND q.site_id IN (SELECT public.nx_visible_site_ids())
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.project_jobs j WHERE j.id = p_job AND public.nx_can_see_project(j.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_commissioning_run(p_run uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.commissioning_runs r WHERE r.id = p_run AND public.nx_can_see_project(r.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_site_log(p_log uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.site_logs l WHERE l.id = p_log AND public.nx_can_see_project(l.project_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_cost_center(p_cc uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.project_cost_centers c WHERE c.id = p_cc AND public.nx_can_see_project(c.project_id)
  )
$$;

-- An invoice is visible through its site or its project; with neither, Admin-only.
CREATE OR REPLACE FUNCTION public.nx_can_see_invoice(p_invoice uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.invoices i
    WHERE i.id = p_invoice
      AND ((i.site_id IS NOT NULL AND i.site_id IN (SELECT public.nx_visible_site_ids()))
        OR (i.project_id IS NOT NULL AND public.nx_can_see_project(i.project_id)))
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_can_see_contract(p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.service_contracts c
    WHERE c.id = p_contract AND c.site_id IN (SELECT public.nx_visible_site_ids())
  )
$$;

-- A schedule job: visible through its site or project. A job tied to a client but no site or
-- project is Admin-only; an internal job (no client, site or project) is not site data.
CREATE OR REPLACE FUNCTION public.nx_can_see_schedule_job(p_job uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.schedule_jobs j
    WHERE j.id = p_job
      AND ((j.site_id IS NOT NULL AND j.site_id IN (SELECT public.nx_visible_site_ids()))
        OR (j.project_id IS NOT NULL AND public.nx_can_see_project(j.project_id))
        OR (j.site_id IS NULL AND j.project_id IS NULL AND j.client_id IS NULL))
  )
$$;

CREATE OR REPLACE FUNCTION public.nx_try_uuid(p text)
RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END
$$;

-- Polymorphic records (activity_log, attachments, email_log). Site-derived types resolve to
-- their host; a record that no longer exists resolves to "not visible" (fail closed). Types
-- that aren't site data are visible as before. An UNKNOWN type is hidden from scoped users, so
-- a new record type must be added here deliberately.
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
    WHEN 'job_task' THEN RETURN EXISTS (SELECT 1 FROM public.job_tasks t WHERE t.id = u AND public.nx_can_see_project(t.project_id));
    WHEN 'deficiency' THEN RETURN EXISTS (SELECT 1 FROM public.job_deficiencies d WHERE d.id = u AND public.nx_can_see_project(d.project_id));
    WHEN 'commissioning_item' THEN RETURN EXISTS (SELECT 1 FROM public.commissioning_items i WHERE i.id = u AND public.nx_can_see_commissioning_run(i.run_id));
    WHEN 'site_log' THEN RETURN public.nx_can_see_site_log(u);
    WHEN 'project_bond' THEN RETURN EXISTS (SELECT 1 FROM public.project_bonds b WHERE b.id = u AND public.nx_can_see_project(b.project_id));
    WHEN 'folder' THEN RETURN EXISTS (SELECT 1 FROM public.attachment_folders f WHERE f.id = u AND public.nx_can_see_site(f.site_id));
    WHEN 'invoice' THEN RETURN public.nx_can_see_invoice(u);
    WHEN 'service_contract' THEN RETURN public.nx_can_see_contract(u);
    WHEN 'device' THEN RETURN EXISTS (SELECT 1 FROM public.devices d WHERE d.id = u AND public.nx_can_see_site(d.site_id));
    WHEN 'device_floor' THEN RETURN EXISTS (SELECT 1 FROM public.device_floors f WHERE f.id = u AND public.nx_can_see_site(f.site_id));
    WHEN 'purchase_order' THEN RETURN EXISTS (
      SELECT 1 FROM public.purchase_orders po WHERE po.id = u
        AND ((po.project_id IS NULL AND po.site_id IS NULL)
          OR (po.project_id IS NOT NULL AND public.nx_can_see_project(po.project_id))
          OR (po.project_id IS NULL AND public.nx_can_see_site(po.site_id))));
    -- An attachment's own activity row carries its host as the parent; the parent check decides.
    WHEN 'attachment' THEN RETURN true;
    -- Not site data: visible as before (module gates still apply in the app).
    WHEN 'inventory', 'inventory_product', 'product', 'product_image', 'stock_movement', 'pickup_slip',
         'rma', 'vendor', 'subcontractor', 'subcontractor_compliance', 'subcontractor_doc',
         'tech_certification', 'saved_report', 'ui_theme', 'balance_snapshot' THEN RETURN true;
    ELSE RETURN false;
  END CASE;
END $$;

GRANT EXECUTE ON FUNCTION public.nx_visible_site_ids(), public.nx_can_see_site(uuid),
  public.nx_can_see_client(uuid), public.nx_can_see_project(uuid), public.nx_can_see_quote(text),
  public.nx_can_see_job(uuid), public.nx_can_see_commissioning_run(uuid), public.nx_can_see_site_log(uuid),
  public.nx_can_see_cost_center(uuid), public.nx_can_see_invoice(uuid), public.nx_can_see_contract(uuid),
  public.nx_can_see_schedule_job(uuid), public.nx_try_uuid(text), public.nx_can_see_entity(text, text)
  TO authenticated, service_role;

-- ── Replace the open policies ──────────────────────────────────────────────────
-- One row per table: (table, the commands it had, the scope predicate over its own columns).
-- Every authenticated policy on these tables is dropped, then recreated scoped, with the SAME
-- command set the table had. A command gets USING (the row must be visible) and, for writes,
-- WITH CHECK (the row written must be visible), so a scoped user can't write to a site they
-- don't hold, or create a client or site they couldn't then see. activity_log is handled
-- separately below (its INSERT policy is kept).
CREATE TEMP TABLE nx_scope_policy (tbl text PRIMARY KEY, cmds text NOT NULL, pred text NOT NULL) ON COMMIT DROP;
INSERT INTO nx_scope_policy (tbl, cmds, pred) VALUES
    ('clients', 'select+insert+update+delete', 'public.nx_can_see_client(id)'),
    ('sites', 'select+insert+update', 'public.nx_can_see_site(id)'),
    ('contacts', 'select+insert+update', 'public.is_admin() OR (site_id IS NOT NULL AND public.nx_can_see_site(site_id)) OR (site_id IS NULL AND client_id IS NOT NULL AND public.nx_can_see_client(client_id))'),
    ('quotes', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('projects', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('project_jobs', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('project_quotes', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('project_cost_centers', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('project_deposits', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('project_bonds', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('job_tasks', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('job_assignments', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('job_deficiencies', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('commissioning_runs', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('site_logs', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('schedule_milestones', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('schedule_baselines', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('task_dependencies', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('holdback_releases', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('margin_snapshots', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('warranties', 'select+all', 'public.nx_can_see_project(project_id)'),
    ('job_line_items', 'select+all', 'public.nx_can_see_job(job_id)'),
    ('job_dependencies', 'select+all', 'public.nx_can_see_job(job_id)'),
    ('commissioning_items', 'select+all', 'public.nx_can_see_commissioning_run(run_id)'),
    ('site_log_crew', 'select+all', 'public.nx_can_see_site_log(site_log_id)'),
    ('labour_entries', 'select+all', 'public.nx_can_see_cost_center(cost_center_id)'),
    ('purchase_orders', 'select+all', 'public.is_admin() OR (project_id IS NULL AND site_id IS NULL) OR (project_id IS NOT NULL AND public.nx_can_see_project(project_id)) OR (project_id IS NULL AND public.nx_can_see_site(site_id))'),
    ('vendor_bills', 'select+all', 'project_id IS NULL OR public.nx_can_see_project(project_id)'),
    ('sub_agreements', 'select+all', 'project_id IS NULL OR public.nx_can_see_project(project_id)'),
    ('invoices', 'select+all', 'public.nx_can_see_invoice(id)'),
    ('invoice_lines', 'select+all', 'public.nx_can_see_invoice(invoice_id)'),
    ('invoice_payments', 'select+all', 'public.nx_can_see_invoice(invoice_id)'),
    ('deposit_applications', 'select+all', 'public.nx_can_see_invoice(invoice_id)'),
    ('service_contracts', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('service_contract_lines', 'select+all', 'public.nx_can_see_contract(contract_id)'),
    ('service_contract_invoices', 'select+all', 'public.nx_can_see_contract(contract_id)'),
    ('service_contract_credits', 'select+all', 'public.nx_can_see_contract(contract_id)'),
    ('service_contract_late_fees', 'select+all', 'public.nx_can_see_contract(contract_id)'),
    ('schedule_jobs', 'select+all', 'public.nx_can_see_schedule_job(id)'),
    ('schedule_assignments', 'select+all', 'public.nx_can_see_schedule_job(schedule_job_id)'),
    ('schedule_audit', 'select+insert', 'public.nx_can_see_schedule_job(schedule_job_id)'),
    ('devices', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('device_floors', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('attachment_folders', 'select+all', 'public.nx_can_see_site(site_id)'),
    ('attachments', 'select+all', 'public.nx_can_see_entity(entity_type, entity_id)'),
    ('quote_portal_sends', 'select', 'public.nx_can_see_quote(quote_id)'),
    ('quote_portal_recipients', 'select', 'public.nx_can_see_quote(quote_id)'),
    ('quote_acceptances', 'select', 'public.nx_can_see_quote(quote_id)'),
    ('email_log', 'select', 'public.is_admin() OR entity_type IS NULL OR public.nx_can_see_entity(entity_type, entity_id)'),
    ('balance_snapshots', 'select+all', 'public.is_admin()'),
    ('client_invitations', 'select+all', 'public.is_admin()');

DO $$
DECLARE r record; p record; c text;
BEGIN
  -- drop the old authenticated policies
  FOR p IN
    SELECT pol.tablename, pol.policyname FROM pg_policies pol
    WHERE pol.schemaname = 'public' AND 'authenticated' = ANY(pol.roles)
      AND pol.tablename IN (SELECT tbl FROM nx_scope_policy)
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
  -- create the scoped ones
  FOR r IN SELECT * FROM nx_scope_policy LOOP
    FOREACH c IN ARRAY string_to_array(r.cmds, '+') LOOP
      CASE c
        WHEN 'select' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)', r.tbl || '_scope_select', r.tbl, r.pred);
        WHEN 'all' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (%s) WITH CHECK (%s)', r.tbl || '_scope_write', r.tbl, r.pred, r.pred);
        WHEN 'insert' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', r.tbl || '_scope_insert', r.tbl, r.pred);
        WHEN 'update' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', r.tbl || '_scope_update', r.tbl, r.pred, r.pred);
        WHEN 'delete' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', r.tbl || '_scope_delete', r.tbl, r.pred);
      END CASE;
    END LOOP;
  END LOOP;
END $$;

-- activity_log: a row is visible only if its record AND its roll-up parent are visible. A site
-- event rolled up to its client is hidden from a rep on that client who doesn't hold that site.
DROP POLICY IF EXISTS activity_log_select_authenticated ON public.activity_log;
CREATE POLICY activity_log_scope_select ON public.activity_log FOR SELECT TO authenticated
  USING (public.is_admin() OR (
    public.nx_can_see_entity(entity_type, entity_id::text)
    AND (parent_type IS NULL OR public.nx_can_see_entity(parent_type, parent_id::text))));

-- ── 2f / 2g: create and approve rights ─────────────────────────────────────────
DELETE FROM public.role_permission_matrix WHERE role = 'SalesRep' AND resource = 'clients' AND action = 'create';
DELETE FROM public.role_permission_matrix WHERE role = 'ProjectManager' AND resource = 'quotes' AND action = 'approve';
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
VALUES
  (NULL, 'SalesRep', 'clients', 'create', 'role_baseline_revoke', 'granted', NULL,
   'SCOPE-1 (migration 0141): Sales Reps cannot create clients or sites; an Admin creates and assigns them.'),
  (NULL, 'ProjectManager', 'quotes', 'approve', 'role_baseline_revoke', 'granted', NULL,
   'SCOPE-1 (migration 0141): quote approval is Admin-only.');

-- ── 2e: backfill — every existing site is assigned to the active Admin ─────────
INSERT INTO public.site_assignments (site_id, user_id, created_by)
SELECT s.id, p.id, p.id
FROM public.sites s
CROSS JOIN public.profiles p
WHERE p.role = 'Admin' AND p.status = 'Active'
ON CONFLICT DO NOTHING;

-- ── Existence checks: the migration fails (and rolls back) unless every piece landed ──
DO $chk$
DECLARE v_missing text; v_n int;
BEGIN
  IF to_regclass('public.site_assignments') IS NULL THEN
    RAISE EXCEPTION 'SCOPE-1 check: site_assignments missing';
  END IF;
  SELECT string_agg(f, ', ') INTO v_missing FROM unnest(ARRAY[
    'nx_visible_site_ids','nx_can_see_site','nx_can_see_client','nx_can_see_project','nx_can_see_quote',
    'nx_can_see_job','nx_can_see_commissioning_run','nx_can_see_site_log','nx_can_see_cost_center',
    'nx_can_see_invoice','nx_can_see_contract','nx_can_see_schedule_job','nx_try_uuid','nx_can_see_entity']) f
  WHERE NOT EXISTS (SELECT 1 FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace
                    WHERE n.nspname = 'public' AND pr.proname = f);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'SCOPE-1 check: functions missing: %', v_missing; END IF;
  -- every scoped table: RLS on, at least one scoped policy, and NO open (true) authenticated policy left
  SELECT string_agg(t.tbl, ', ') INTO v_missing FROM nx_scope_policy t
  WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tbl
                    AND p.policyname LIKE t.tbl || '_scope_%')
     OR EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.tbl
                AND 'authenticated' = ANY(p.roles) AND (p.qual = 'true' OR p.with_check = 'true'))
     OR NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = ('public.' || t.tbl)::regclass);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'SCOPE-1 check: tables not scoped: %', v_missing; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_log'
                 AND policyname = 'activity_log_scope_select')
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_log'
                AND cmd = 'SELECT' AND qual = 'true') THEN
    RAISE EXCEPTION 'SCOPE-1 check: activity_log select not scoped';
  END IF;
  SELECT count(*) INTO v_n FROM public.role_permission_matrix
  WHERE (role = 'SalesRep' AND resource = 'clients' AND action = 'create')
     OR (role = 'ProjectManager' AND resource = 'quotes' AND action = 'approve');
  IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-1 check: create/approve rows still granted (%)', v_n; END IF;
  -- backfill: with an active Admin, every site is assigned to them
  IF EXISTS (SELECT 1 FROM public.profiles WHERE role = 'Admin' AND status = 'Active') THEN
    SELECT count(*) INTO v_n FROM public.sites s WHERE NOT EXISTS (
      SELECT 1 FROM public.site_assignments sa JOIN public.profiles p ON p.id = sa.user_id
      WHERE sa.site_id = s.id AND p.role = 'Admin' AND p.status = 'Active');
    IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-1 check: % site(s) not backfilled', v_n; END IF;
  END IF;
END $chk$;

COMMIT;

-- ── Reverse migration (NOT run; for reference) ────────────────────────────────
-- Restores the pre-0141 behaviour (everyone signed in sees everything). In one transaction:
--   1. For each table in the policy list above: DROP POLICY <tbl>_scope_select / _scope_write /
--      _scope_insert / _scope_update / _scope_delete, and recreate the original open policies
--      (FOR SELECT TO authenticated USING (true), and the table's original write policies with
--      USING (true) / WITH CHECK (true)), as defined in the migration that created each table.
--   2. DROP POLICY activity_log_scope_select; CREATE POLICY activity_log_select_authenticated
--      ON public.activity_log FOR SELECT TO authenticated USING (true).
--   3. INSERT INTO role_permission_matrix (role, resource, action) VALUES
--      ('SalesRep','clients','create'), ('ProjectManager','quotes','approve');
--      plus two permission_audit 'role_baseline_grant' rows saying why.
--   4. DROP FUNCTION the fourteen nx_* functions; DROP TABLE public.site_assignments.
-- The app code (gates on create/approve, Admin-only scheduled reports) would still refuse those
-- actions until reverted too.

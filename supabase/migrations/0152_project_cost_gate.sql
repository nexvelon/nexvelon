-- PERM-GRANULAR-1 (1d) — project costs are no longer readable straight from the database.
--
-- Before: anyone who could see a job read its line items' unit_cost / quoted_unit_cost,
-- its labour cost_rate / amount, every tech's default_cost_rate (techs was USING (true)),
-- and — with financials:view — every margin snapshot. The app blanked some of this on
-- screen (rollup, WIP) under the borrowed financials:edit cell, but a direct API call
-- returned all of it.
--
-- After (Jay, 2026-12-05): "Admin + Accountant only, and PM can view but not change,
-- until I allow PM" — and every part of it must be grantable per role and per person.
--   • projects:viewCost  (existing grid cell, unused until now) — may SEE project cost.
--       Admin, Accountant, ProjectManager.
--   • projects:editCost  (NEW grid column `editCost`) — may CHANGE project cost.
--       Admin, Accountant. Changing also needs viewCost (no blind edits).
--
-- What the database now does:
--   1. Cost columns are not granted to signed-in users at all:
--        job_line_items.unit_cost, quoted_unit_cost · labour_entries.cost_rate, amount ·
--        techs.default_cost_rate.
--      (Table-level SELECT is revoked and re-granted column by column, because a
--      column-level REVOKE under a table-level GRANT does nothing.) A NEW column on these
--      tables is therefore unreadable until granted — the guard test lists them.
--   2. They are read only through nx_line_item_costs / nx_labour_costs /
--      nx_tech_cost_rates, which return rows only to viewCost holders and only for rows
--      the caller can already see. Everyone else gets nothing → the app shows null,
--      never 0 (§2.8).
--   3. Writes: a line item's cost can be set or changed only with editCost (trigger;
--      a new line by anyone else must carry cost 0 and no quoted cost). Labour entries
--      are cost records outright: writing one needs editCost. Margin snapshots: reading
--      needs viewCost, taking / deleting needs editCost. Techs: writes are Admin-only
--      (the Settings → Techs pane already is), replacing USING (true).
--
-- Data: job_line_items 0 rows, labour_entries 0, techs 0, margin_snapshots 0 — nothing
-- to migrate. role_permission_matrix 306 → 327 (+21), permission_audit 108 → 129 (+21).
-- No existing row of any table is updated or deleted.

-- ── The two switches ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_can_see_project_cost()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_has_perm('projects', 'viewCost')
$$;

CREATE OR REPLACE FUNCTION public.nx_can_edit_project_cost()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_has_perm('projects', 'viewCost') AND public.nx_has_perm('projects', 'editCost')
$$;

-- ── 1. Column grants ─────────────────────────────────────────────────────────
REVOKE SELECT ON public.job_line_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, job_id, cost_center_id, line_kind, item_code, description, category,
              quantity, unit_price, discount_pct, taxable, quoted_quantity,
              quoted_unit_price, quoted_discount_pct, sort_order, created_by, updated_by,
              created_at, updated_at, cost_code_id)
  ON public.job_line_items TO authenticated;

REVOKE SELECT ON public.labour_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, cost_center_id, tech_id, tech_name, worked_on, hours, note,
              created_by, updated_by, created_at, updated_at)
  ON public.labour_entries TO authenticated;

REVOKE SELECT ON public.techs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, name, is_active, created_at, updated_at) ON public.techs TO authenticated;

-- ── 2. The only way to read them ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_line_item_costs(p_ids uuid[])
RETURNS TABLE (id uuid, unit_cost numeric, quoted_unit_cost numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT li.id, li.unit_cost, li.quoted_unit_cost
  FROM public.job_line_items li
  WHERE public.nx_can_see_project_cost()
    AND li.id = ANY (p_ids)
    AND public.nx_can_see_job(li.job_id)
$$;

CREATE OR REPLACE FUNCTION public.nx_labour_costs(p_ids uuid[])
RETURNS TABLE (id uuid, cost_rate numeric, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT le.id, le.cost_rate, le.amount
  FROM public.labour_entries le
  WHERE public.nx_can_see_project_cost()
    AND le.id = ANY (p_ids)
    AND public.nx_can_see_cost_center(le.cost_center_id)
$$;

CREATE OR REPLACE FUNCTION public.nx_tech_cost_rates(p_ids uuid[])
RETURNS TABLE (id uuid, default_cost_rate numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.default_cost_rate
  FROM public.techs t
  WHERE public.nx_can_see_project_cost()
    AND t.id = ANY (p_ids)
$$;

REVOKE EXECUTE ON FUNCTION public.nx_can_see_project_cost(), public.nx_can_edit_project_cost(),
  public.nx_line_item_costs(uuid[]), public.nx_labour_costs(uuid[]), public.nx_tech_cost_rates(uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_can_see_project_cost(), public.nx_can_edit_project_cost(),
  public.nx_line_item_costs(uuid[]), public.nx_labour_costs(uuid[]), public.nx_tech_cost_rates(uuid[])
  TO authenticated, service_role;

-- ── 3a. Line items: cost is set / changed only with editCost ─────────────────
-- SECURITY INVOKER on purpose: current_user is the caller's role, so the service role
-- (server-side copies such as quote conversion, already gated by the app) and migrations
-- pass, while every signed-in API call is checked.
CREATE OR REPLACE FUNCTION public.nx_guard_line_item_cost()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF public.nx_can_edit_project_cost() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.unit_cost, 0) <> 0 OR NEW.quoted_unit_cost IS NOT NULL THEN
      RAISE EXCEPTION 'Changing project cost needs projects:editCost.' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.unit_cost IS DISTINCT FROM OLD.unit_cost
     OR NEW.quoted_unit_cost IS DISTINCT FROM OLD.quoted_unit_cost THEN
    RAISE EXCEPTION 'Changing project cost needs projects:editCost.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS job_line_items_guard_cost ON public.job_line_items;
CREATE TRIGGER job_line_items_guard_cost
  BEFORE INSERT OR UPDATE ON public.job_line_items
  FOR EACH ROW EXECUTE FUNCTION public.nx_guard_line_item_cost();

-- ── 3b. Labour entries are cost records: writing one needs editCost ──────────
DROP POLICY IF EXISTS labour_entries_scope_write ON public.labour_entries;
CREATE POLICY labour_entries_scope_write ON public.labour_entries FOR ALL TO authenticated
  USING (public.nx_can_edit_project_cost() AND public.nx_can_see_cost_center(cost_center_id))
  WITH CHECK (public.nx_can_edit_project_cost() AND public.nx_can_see_cost_center(cost_center_id));

-- ── 3c. Margin snapshots ─────────────────────────────────────────────────────
DROP POLICY IF EXISTS margin_snapshots_scope_select ON public.margin_snapshots;
CREATE POLICY margin_snapshots_scope_select ON public.margin_snapshots FOR SELECT TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_see_project_cost()
         AND public.nx_can_see_project(project_id));
DROP POLICY IF EXISTS margin_snapshots_scope_write ON public.margin_snapshots;
CREATE POLICY margin_snapshots_scope_write ON public.margin_snapshots FOR ALL TO authenticated
  USING (public.nx_module_view('financials') AND public.nx_can_edit_project_cost()
         AND public.nx_can_see_project(project_id))
  WITH CHECK (public.nx_module_view('financials') AND public.nx_can_edit_project_cost()
              AND public.nx_can_see_project(project_id));

-- ── 3d. Techs: Admin-only writes (was USING (true)) ──────────────────────────
DROP POLICY IF EXISTS techs_write_authenticated ON public.techs;
CREATE POLICY techs_write_admin ON public.techs FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── 4. Role baselines, audited ───────────────────────────────────────────────
-- Admin holds every cell, so it gets the new column on every resource (as 0145 did for
-- `sites`). Only projects:editCost is checked anywhere; the other editCost cells do
-- nothing yet, like most viewCost cells.
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT 'Admin', r, 'editCost'
FROM unnest(ARRAY['activity','clients','dashboard','devices','financials','inventory','projects',
                  'purchaseOrders','quotes','records','reports','rmas','scheduling','settings',
                  'sites','subcontractors','users','vendors']) r
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, 'Admin', r, 'editCost', 'role_baseline_grant', NULL, 'granted',
       'PERM-GRANULAR-1 1d (migration 0152): new grid column `editCost`; Admin holds every cell.'
FROM unnest(ARRAY['activity','clients','dashboard','devices','financials','inventory','projects',
                  'purchaseOrders','quotes','records','reports','rmas','scheduling','settings',
                  'sites','subcontractors','users','vendors']) r;

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('Accountant', 'projects', 'viewCost'),
  ('Accountant', 'projects', 'editCost'),
  ('ProjectManager', 'projects', 'viewCost')
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'Accountant', 'projects', 'viewCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 1d (migration 0152): Jay — project costs are Admin + Accountant; Accountants see line, labour and tech costs and margin snapshots.'),
  (NULL, 'Accountant', 'projects', 'editCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 1d (migration 0152): Jay — Admin + Accountant change project costs (line unit cost, labour, snapshots).'),
  (NULL, 'ProjectManager', 'projects', 'viewCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 1d (migration 0152): Jay — "PM can view but not change, until I allow PM". projects:editCost stays off for PMs.');

-- ── Self-check ───────────────────────────────────────────────────────────────
DO $chk$
DECLARE v_bad text; v_n int;
BEGIN
  SELECT string_agg(table_name || '.' || column_name, ', ') INTO v_bad
  FROM information_schema.column_privileges
  WHERE table_schema = 'public' AND grantee IN ('authenticated', 'anon', 'PUBLIC')
    AND privilege_type = 'SELECT'
    AND (table_name, column_name) IN (('job_line_items','unit_cost'), ('job_line_items','quoted_unit_cost'),
                                      ('labour_entries','cost_rate'), ('labour_entries','amount'),
                                      ('techs','default_cost_rate'));
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION '0152: cost columns still readable: %', v_bad; END IF;

  IF NOT has_column_privilege('authenticated', 'public.job_line_items', 'unit_price', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.labour_entries', 'hours', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.techs', 'name', 'SELECT') THEN
    RAISE EXCEPTION '0152: a non-cost column lost its SELECT grant';
  END IF;

  SELECT count(*) INTO v_n FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'techs' AND (qual = 'true' OR with_check = 'true')
    AND cmd <> 'SELECT';
  IF v_n > 0 THEN RAISE EXCEPTION '0152: techs still has an open write rule'; END IF;

  SELECT count(*) INTO v_n FROM public.permission_audit WHERE reason LIKE 'PERM-GRANULAR-1 1d (migration 0152)%';
  IF v_n <> 21 THEN RAISE EXCEPTION '0152: expected 21 audit rows, found %', v_n; END IF;
END $chk$;

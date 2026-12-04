-- 0142_nav1_module_permissions.sql
-- NAV-1 — hide what a user cannot use. The sidebar and every module's pages now
-- follow the permission matrix in this table (role baseline + per-user overrides),
-- so Jay changes a role's modules in Users & Permissions and the sidebar follows.
--
-- WHY NEW PERMISSIONS. Five modules borrowed another module's permission, so a role
-- couldn't see Inventory without also seeing Vendors, or Projects without Devices.
-- They now have their own (resource text; no CHECK constraint, no schema change):
--   devices (was projects) · vendors, purchaseOrders, rmas (were inventory) ·
--   activity (was reports).
--
-- WHAT THIS MODIFIES (role_permission_matrix has rows; reviewed by Jay before applying):
--   • ADDS 80 rows. Admin: every action on the five new resources (5 × 11 = 55).
--     Every other role gets :view on a new resource exactly where it reached that
--     module before, so nobody but the Sales Rep loses a module (25 rows).
--   • REMOVES 2 rows: SalesRep reports:view and subcontractors:view. With the five
--     new resources left ungranted, this is Jay's Sales Rep baseline: no Devices,
--     Vendors, Subcontractors, Purchase Orders, Returns/RMAs, Reports or Activity.
--   • One permission_audit row per change (82), with the reason.
-- 204 rows before → 282 after, equal to lib/permissions.ts (the parity tests check it).

BEGIN;

INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT 'Admin', r, a
FROM unnest(ARRAY['devices','vendors','purchaseOrders','rmas','activity']) r,
     unnest(ARRAY['view','create','edit','delete','approve','convert','viewMargin','viewInternal','viewCost','viewAll','manage']) a
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('Accountant', 'activity', 'view'),
  ('Accountant', 'devices', 'view'),
  ('Accountant', 'purchaseOrders', 'view'),
  ('Accountant', 'rmas', 'view'),
  ('Accountant', 'vendors', 'view'),
  ('ProjectManager', 'activity', 'view'),
  ('ProjectManager', 'devices', 'view'),
  ('ProjectManager', 'purchaseOrders', 'view'),
  ('ProjectManager', 'rmas', 'view'),
  ('ProjectManager', 'vendors', 'view'),
  ('ViewOnly', 'activity', 'view'),
  ('ViewOnly', 'devices', 'view'),
  ('ViewOnly', 'purchaseOrders', 'view'),
  ('ViewOnly', 'rmas', 'view'),
  ('ViewOnly', 'vendors', 'view'),
  ('Warehouse', 'activity', 'view'),
  ('Warehouse', 'devices', 'view'),
  ('Warehouse', 'purchaseOrders', 'view'),
  ('Warehouse', 'rmas', 'view'),
  ('Warehouse', 'vendors', 'view'),
  ('Technician', 'devices', 'view'),
  ('Technician', 'purchaseOrders', 'view'),
  ('Technician', 'rmas', 'view'),
  ('Technician', 'vendors', 'view'),
  ('Subcontractor', 'devices', 'view')
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, m.role, m.resource, m.action, 'role_baseline_grant', NULL, 'granted',
       'NAV-1 (migration 0142): the module now has its own permission; granted where the role already reached it.'
FROM public.role_permission_matrix m
WHERE m.resource IN ('devices','vendors','purchaseOrders','rmas','activity');

DELETE FROM public.role_permission_matrix
WHERE role = 'SalesRep' AND action = 'view' AND resource IN ('reports', 'subcontractors');

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
VALUES
  (NULL, 'SalesRep', 'reports', 'view', 'role_baseline_revoke', 'granted', NULL,
   'NAV-1 (migration 0142): Jay''s Sales Rep baseline excludes Reports.'),
  (NULL, 'SalesRep', 'subcontractors', 'view', 'role_baseline_revoke', 'granted', NULL,
   'NAV-1 (migration 0142): Jay''s Sales Rep baseline excludes Subcontractors.');

-- ── Existence checks: the migration fails (and rolls back) unless every piece landed ──
DO $chk$
DECLARE v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM public.role_permission_matrix;
  IF v_n <> 282 THEN RAISE EXCEPTION 'NAV-1 check: expected 282 matrix rows, found %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.role_permission_matrix
  WHERE role = 'Admin' AND resource IN ('devices','vendors','purchaseOrders','rmas','activity');
  IF v_n <> 55 THEN RAISE EXCEPTION 'NAV-1 check: Admin should hold 55 new cells, found %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.role_permission_matrix
  WHERE role = 'SalesRep' AND resource IN ('devices','vendors','subcontractors','purchaseOrders','rmas','reports','activity');
  IF v_n <> 0 THEN RAISE EXCEPTION 'NAV-1 check: Sales Rep still holds % hidden-module cells', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.permission_audit WHERE reason LIKE 'NAV-1 (migration 0142)%';
  IF v_n <> 82 THEN RAISE EXCEPTION 'NAV-1 check: expected 82 audit rows, found %', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse migration (NOT run; for reference) ────────────────────────────────
--   DELETE FROM role_permission_matrix WHERE resource IN ('devices','vendors','purchaseOrders','rmas','activity');
--   INSERT INTO role_permission_matrix (role, resource, action) VALUES
--     ('SalesRep','reports','view'), ('SalesRep','subcontractors','view');
--   plus permission_audit rows saying why. The app would then hide those five modules from
--   every non-Admin until lib/permissions.ts and lib/nav/modules.ts are reverted too.

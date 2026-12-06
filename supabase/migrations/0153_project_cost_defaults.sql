-- PERM-GRANULAR-1 (1d correction) — project-cost defaults, as Jay clarified (2026-12-05):
--   "Default today: Admin + Accountant only. Project Manager does NOT get
--    projects:viewCost." … "viewing costs and changing costs must be TWO separate
--    switches" … "both default off for every role except Admin".
--   Asked which applies to Accountant, Jay chose: sees costs, can't change them.
--
-- Result:
--   projects:viewCost  — Admin, Accountant
--   projects:editCost  — Admin only
-- Both stay grantable per role and per person; every change is audited.
--
-- Data: role_permission_matrix 327 → 325 (−2: ProjectManager·projects·viewCost,
-- Accountant·projects·editCost). permission_audit 129 → 131 (+2). No other table.

DELETE FROM public.role_permission_matrix
WHERE (role, resource, action) IN (('ProjectManager', 'projects', 'viewCost'),
                                   ('Accountant', 'projects', 'editCost'));

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'ProjectManager', 'projects', 'viewCost', 'role_baseline_revoke', 'granted', NULL,
   'PERM-GRANULAR-1 1d correction (migration 0153): Jay — "Project Manager does NOT get projects:viewCost". Default is Admin + Accountant; grant it per role or per person later.'),
  (NULL, 'Accountant', 'projects', 'editCost', 'role_baseline_revoke', 'granted', NULL,
   'PERM-GRANULAR-1 1d correction (migration 0153): Jay — viewing and changing cost are separate switches; Accountant sees cost but does not change it. projects:editCost is Admin only by default.');

DO $chk$
DECLARE v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM public.role_permission_matrix
  WHERE resource = 'projects' AND action IN ('viewCost', 'editCost') AND role <> 'Admin'
    AND NOT (role = 'Accountant' AND action = 'viewCost');
  IF v_n <> 0 THEN RAISE EXCEPTION '0153: unexpected project-cost grants remain (%)', v_n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.role_permission_matrix WHERE role = 'Accountant' AND resource = 'projects' AND action = 'viewCost') THEN
    RAISE EXCEPTION '0153: Accountant lost projects:viewCost';
  END IF;
  SELECT count(*) INTO v_n FROM public.permission_audit WHERE reason LIKE 'PERM-GRANULAR-1 1d correction (migration 0153)%';
  IF v_n <> 2 THEN RAISE EXCEPTION '0153: expected 2 audit rows, found %', v_n; END IF;
END $chk$;

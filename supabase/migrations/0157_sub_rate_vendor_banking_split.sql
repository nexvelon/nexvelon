-- PERM-GRANULAR-1 Step 2.4 — viewing and changing are separate switches (Jay,
-- 2026-12-05: "viewing and editing are ALWAYS separate switches").
--
-- 1. A subcontractor's default labour rate had no switch: anyone who could see
--    subcontractors saw it; anyone who could create / edit one changed it.
--      seeing it   → subcontractors:viewCost  (every role holding subcontractors:view)
--      changing it → subcontractors:editCost  (every role holding subcontractors:create/edit)
-- 2. Changing a vendor's bank account number came with inventory:create / edit (seeing it
--    is financials:view, the SEC-2 reveal). Changing it is now vendors:manage, granted to
--    every role holding inventory:create / edit. (Moving it under financials:edit would
--    have taken it away from ProjectManager and Warehouse — that is Jay's call, not a split.)
--
-- No one gains or loses anything; Admin holds every cell. user_permission_overrides is empty.
-- Data: role_permission_matrix 329 → 337 (+8), permission_audit 135 → 143 (+8).

INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT DISTINCT m.role, 'subcontractors', 'viewCost' FROM public.role_permission_matrix m
WHERE m.resource = 'subcontractors' AND m.action = 'view' AND m.role <> 'Admin'
ON CONFLICT DO NOTHING;
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT DISTINCT m.role, 'subcontractors', 'editCost' FROM public.role_permission_matrix m
WHERE m.resource = 'subcontractors' AND m.action IN ('create', 'edit') AND m.role <> 'Admin'
ON CONFLICT DO NOTHING;
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT DISTINCT m.role, 'vendors', 'manage' FROM public.role_permission_matrix m
WHERE m.resource = 'inventory' AND m.action IN ('create', 'edit') AND m.role <> 'Admin'
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, m.role, m.resource, m.action, 'role_baseline_grant', NULL, 'granted',
       CASE
         WHEN m.resource = 'subcontractors' AND m.action = 'viewCost' THEN
           'PERM-GRANULAR-1 Step 2.4 (migration 0157): seeing a subcontractor''s labour rate split from subcontractors:view; this role saw it, so nothing changes.'
         WHEN m.resource = 'subcontractors' AND m.action = 'editCost' THEN
           'PERM-GRANULAR-1 Step 2.4 (migration 0157): changing a subcontractor''s labour rate split from subcontractors:create/edit; this role could, so nothing changes.'
         ELSE
           'PERM-GRANULAR-1 Step 2.4 (migration 0157): changing a vendor''s bank account (vendors:manage) split from inventory:create/edit; this role could, so nothing changes.'
       END
FROM public.role_permission_matrix m
WHERE m.role <> 'Admin'
  AND ((m.resource = 'subcontractors' AND m.action IN ('viewCost', 'editCost'))
       OR (m.resource = 'vendors' AND m.action = 'manage'));

DO $chk$
DECLARE v_n int; v_missing text;
BEGIN
  SELECT count(*) INTO v_n FROM public.permission_audit WHERE reason LIKE 'PERM-GRANULAR-1 Step 2.4 (migration 0157)%';
  IF v_n <> 8 THEN RAISE EXCEPTION '0157: expected 8 audit rows, found %', v_n; END IF;
  SELECT string_agg(DISTINCT m.role, ', ') INTO v_missing FROM public.role_permission_matrix m
  WHERE m.resource = 'subcontractors' AND m.action IN ('create', 'edit')
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix v WHERE v.role = m.role AND v.resource = 'subcontractors' AND v.action = 'viewCost');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0157: rate editor that can''t see the rate: %', v_missing; END IF;
  IF EXISTS (SELECT 1 FROM public.user_permission_overrides
             WHERE resource IN ('subcontractors', 'inventory') AND revoked_at IS NULL) THEN
    RAISE EXCEPTION '0157: a per-person override exists — map it first';
  END IF;
END $chk$;

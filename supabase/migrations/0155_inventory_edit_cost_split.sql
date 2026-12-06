-- PERM-GRANULAR-1 Step 2.2 — inventory cost: viewing and changing are separate
-- switches (Jay, 2026-12-05: "viewing and editing are ALWAYS separate switches").
--
-- Changing a product's default cost, a lot's unit cost, a received / manual lot's cost
-- or a PO line's cost came with inventory:edit / inventory:create (manual stock:
-- inventory:delete). It now needs inventory:editCost (+ inventory:viewCost). Without it
-- the app keeps the stored / default cost ("restore on save"), so a redacted form can no
-- longer blank a real cost.
--
-- No one gains or loses anything: editCost goes to every role that could change cost
-- through those cells — ProjectManager (inventory:edit) and Warehouse (inventory:create,
-- edit). Admin holds every cell already (0152). Both also hold inventory:viewCost.
-- user_permission_overrides is empty, so no person is affected differently.
--
-- Data: role_permission_matrix 326 → 328 (+2), permission_audit 132 → 134 (+2).
-- App-level change; the inventory / PO tables' open rules (USING (true)) are a separate,
-- reported database hole and are not touched here.

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('ProjectManager', 'inventory', 'editCost'),
  ('Warehouse', 'inventory', 'editCost')
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'ProjectManager', 'inventory', 'editCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 2.2 (migration 0155): changing inventory / PO cost split from inventory:edit; PMs could change it through inventory:edit, so nothing changes.'),
  (NULL, 'Warehouse', 'inventory', 'editCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 2.2 (migration 0155): changing inventory / PO cost split from inventory:create/edit; Warehouse could change it through those, so nothing changes.');

DO $chk$
DECLARE v_missing text;
BEGIN
  -- Every role that can create / edit / delete inventory must be able to change cost (as before).
  SELECT string_agg(DISTINCT m.role, ', ') INTO v_missing
  FROM public.role_permission_matrix m
  WHERE m.resource = 'inventory' AND m.action IN ('create', 'edit', 'delete')
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix e
                    WHERE e.role = m.role AND e.resource = 'inventory' AND e.action = 'editCost');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0155: inventory writer without editCost: %', v_missing; END IF;
  SELECT string_agg(DISTINCT m.role, ', ') INTO v_missing
  FROM public.role_permission_matrix m
  WHERE m.resource = 'inventory' AND m.action = 'editCost'
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix v
                    WHERE v.role = m.role AND v.resource = 'inventory' AND v.action = 'viewCost');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0155: editCost without viewCost (would be a blind edit): %', v_missing; END IF;
  IF EXISTS (SELECT 1 FROM public.user_permission_overrides
             WHERE resource = 'inventory' AND action IN ('create', 'edit', 'delete') AND revoked_at IS NULL) THEN
    RAISE EXCEPTION '0155: a per-person inventory write override exists — map it to editCost first';
  END IF;
END $chk$;

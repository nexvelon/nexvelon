-- PERM-GRANULAR-1 Step 2.3 — quote line cost / margin: viewing and changing are
-- separate switches (Jay, 2026-12-05: "viewing and editing are ALWAYS separate switches").
--
-- Seeing quote cost and margin is quotes:viewMargin. Changing them came with quotes:edit /
-- create. It now needs quotes:editCost (+ viewMargin). A caller without it gets the
-- existing SEC-1 restore-on-save: existing lines keep their stored cost, a new product
-- line takes the catalog cost, margin is recomputed from the real cost and their price.
--
-- No one gains or loses anything:
--   • ProjectManager could change cost (quotes:edit + viewMargin) → +quotes:editCost.
--   • Admin holds every cell already (0152).
--   • SalesRep (quotes:edit, no viewMargin) was already on restore-on-save and stays so.
--     Unchanged on purpose: a brand-new NON-product line still keeps the cost sent with
--     it (there is no catalog cost to take). Reported to Jay as an open decision.
--   • Accountant (viewMargin, no quotes:edit) can't save quotes at all, as before.
-- user_permission_overrides is empty.
--
-- Data: role_permission_matrix 328 → 329 (+1), permission_audit 134 → 135 (+1).

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('ProjectManager', 'quotes', 'editCost')
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'ProjectManager', 'quotes', 'editCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 2.3 (migration 0156): changing quote line cost / margin split from quotes:edit; PMs could change it (quotes:edit + viewMargin), so nothing changes.');

DO $chk$
DECLARE v_missing text;
BEGIN
  -- Every role that could change quote cost (edit or create, AND viewMargin) holds editCost.
  SELECT string_agg(DISTINCT m.role, ', ') INTO v_missing
  FROM public.role_permission_matrix m
  WHERE m.resource = 'quotes' AND m.action IN ('edit', 'create')
    AND EXISTS (SELECT 1 FROM public.role_permission_matrix v
                WHERE v.role = m.role AND v.resource = 'quotes' AND v.action = 'viewMargin')
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix e
                    WHERE e.role = m.role AND e.resource = 'quotes' AND e.action = 'editCost');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0156: quote cost editor without editCost: %', v_missing; END IF;
  IF EXISTS (SELECT 1 FROM public.user_permission_overrides
             WHERE resource = 'quotes' AND action IN ('edit', 'create', 'viewMargin') AND revoked_at IS NULL) THEN
    RAISE EXCEPTION '0156: a per-person quote override exists — map it first';
  END IF;
END $chk$;

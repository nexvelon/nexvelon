-- PERM-GRANULAR-1 Step 2 — viewing and editing are separate switches (Jay, 2026-12-05:
-- "viewing and editing are ALWAYS separate switches").
--
-- financials:edit was also the switch for SEEING cost-side figures: company P&L, margin,
-- profitability, business snapshot, HST / ITC, T5018 and yearly subcontractor payment
-- totals. Seeing them is now financials:viewCost (an existing grid cell, unused until
-- now); financials:edit is for changes only. Project-level cost (project financial
-- summaries, project P&L, WIP) moves to projects:viewCost (0152/0153).
--
-- No one gains or loses anything: financials:viewCost goes to every role that holds
-- financials:edit today — Admin (already holds every cell) and Accountant. No person has
-- a financials:edit override (user_permission_overrides is empty). projects:viewCost is
-- held by exactly the same roles (Admin, Accountant).
--
-- Data: role_permission_matrix 325 → 326 (+1), permission_audit 131 → 132 (+1). No other
-- table; app-level change only (these figures are computed, not stored columns).

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('Accountant', 'financials', 'viewCost')
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'Accountant', 'financials', 'viewCost', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 2 (migration 0154): split from financials:edit — seeing P&L, margin, HST/ITC, T5018 and payment totals is now its own switch; Accountant held it through financials:edit, so nothing changes.');

DO $chk$
DECLARE v_missing text;
BEGIN
  -- Every role holding financials:edit must hold financials:viewCost (no one loses a view).
  SELECT string_agg(m.role, ', ') INTO v_missing
  FROM public.role_permission_matrix m
  WHERE m.resource = 'financials' AND m.action = 'edit'
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix v
                    WHERE v.role = m.role AND v.resource = 'financials' AND v.action = 'viewCost');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0154: financials:edit without viewCost: %', v_missing; END IF;
  IF EXISTS (SELECT 1 FROM public.user_permission_overrides
             WHERE resource = 'financials' AND action = 'edit' AND revoked_at IS NULL) THEN
    RAISE EXCEPTION '0154: a per-person financials:edit override exists — map it to viewCost first';
  END IF;
END $chk$;

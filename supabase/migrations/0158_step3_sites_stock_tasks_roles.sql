-- PERM-GRANULAR-1 Step 3 — Sites split, stock-task switches, Warehouse and Accountant.
--
-- 3a. Sites gets its own view switch, sites:view, split from clients:view (which opened
--     Clients, Sites and Service Contracts together). Every role holding clients:view
--     gets sites:view, so nobody loses anything; Jay can now give Sites without Clients.
-- 3b. Three stock tasks were all inventory:delete. Each is now its own switch (Jay: "when
--     I want I should be able to remove certain access to certain tasks"):
--       delete a part              → inventory:delete     (unchanged)
--       add stock manually         → inventory:manage
--       reverse a received PO      → purchaseOrders:delete
--     Only Admin held inventory:delete, and Admin holds every cell, so nothing changes
--     for anyone until 3c.
-- 3c. Jay's target state (brief Step 3, answers of 2026-12-05/06):
--   WAREHOUSE — projects yes, quotes no. Jay's reason: a quote before client approval is
--     commercially sensitive, and knowing what Nexvelon is bidding and at what price is
--     information that can leave the company. Once it is a project the work is won and the
--     operational detail is needed to stage parts. Within a project Warehouse sees what is
--     installed and where, NOT profit, loss, margin, labour cost or any money figure.
--       remove: clients:view (Sites stays via 3a; Clients and Service Contracts go),
--               quotes:view, financials:view (invoices, payments, vendor banking),
--               reports:view, devices:view, vendors:manage (banking changes),
--               subcontractors:viewCost (labour rates — a money figure)
--       add:    inventory:delete, inventory:manage, purchaseOrders:delete ("inventory full",
--               each a separate switch), records:viewCompany (company-wide)
--       (projects:viewCost was never granted: project money stays hidden.)
--   ACCOUNTANT — does the books, holds no sites and never will.
--       remove: scheduling:view, scheduling:viewAll, devices:view
--       add:    records:viewCompany, records:viewAllContracts
--
-- Every "no" is a switch Jay can turn back on per role or per person. Every change is
-- audited with its reason. No profile currently holds Warehouse or Accountant (live: one
-- Admin, one SalesRep), and user_permission_overrides is empty — no person's access
-- changes today.
--
-- Data: role_permission_matrix 337 → 339 (+12, −10). permission_audit 143 → 165 (+22).
-- No other table.

-- ── 3a / 3b / 3c grants ──────────────────────────────────────────────────────
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT DISTINCT m.role, 'sites', 'view' FROM public.role_permission_matrix m
WHERE m.resource = 'clients' AND m.action = 'view' AND m.role <> 'Admin'
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, m.role, 'sites', 'view', 'role_baseline_grant', NULL, 'granted',
       'PERM-GRANULAR-1 Step 3a (migration 0158): Sites split from clients:view; this role saw Sites through clients:view, so nothing changes.'
FROM public.role_permission_matrix m
WHERE m.resource = 'clients' AND m.action = 'view' AND m.role <> 'Admin';

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('Warehouse', 'inventory', 'delete'),
  ('Warehouse', 'inventory', 'manage'),
  ('Warehouse', 'purchaseOrders', 'delete'),
  ('Warehouse', 'records', 'viewCompany'),
  ('Accountant', 'records', 'viewCompany'),
  ('Accountant', 'records', 'viewAllContracts')
ON CONFLICT DO NOTHING;

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'Warehouse', 'inventory', 'delete', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse inventory is "full"; delete parts. A separate switch Jay can remove.'),
  (NULL, 'Warehouse', 'inventory', 'manage', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse inventory is "full"; add stock manually (inventory:manage, split from inventory:delete). A separate switch Jay can remove.'),
  (NULL, 'Warehouse', 'purchaseOrders', 'delete', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse inventory is "full"; reverse a received PO (purchaseOrders:delete, split from inventory:delete). A separate switch Jay can remove.'),
  (NULL, 'Warehouse', 'records', 'viewCompany', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse scope level is company-wide (safe since 0151: module permission gates before scope).'),
  (NULL, 'Accountant', 'records', 'viewCompany', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Accountants do the books, hold no sites and never will: company-wide level.'),
  (NULL, 'Accountant', 'records', 'viewAllContracts', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Accountants see every service contract, regardless of seller.');

-- ── 3c removals ──────────────────────────────────────────────────────────────
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, v.role, v.resource, v.action, 'role_baseline_revoke', 'granted', NULL, v.reason
FROM (VALUES
  ('Warehouse', 'clients', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: Clients no, Service Contracts no (Sites stays, via sites:view).'),
  ('Warehouse', 'quotes', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: quotes no. A quote before client approval is commercially sensitive; what Nexvelon is bidding and at what price can leave the company. Once it is a project the work is won.'),
  ('Warehouse', 'financials', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: invoices & payments no, vendor banking no.'),
  ('Warehouse', 'reports', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: reports no.'),
  ('Warehouse', 'devices', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: devices no.'),
  ('Warehouse', 'vendors', 'manage',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse: vendor banking no (changing it, too).'),
  ('Warehouse', 'subcontractors', 'viewCost',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Warehouse sees no money figure; subcontractor labour rates included.'),
  ('Accountant', 'scheduling', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Accountant: scheduling no.'),
  ('Accountant', 'scheduling', 'viewAll',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Accountant: scheduling no.'),
  ('Accountant', 'devices', 'view',
   'PERM-GRANULAR-1 Step 3 (migration 0158): Jay — Accountant: devices no.')
) AS v(role, resource, action, reason)
WHERE EXISTS (SELECT 1 FROM public.role_permission_matrix m
              WHERE m.role = v.role AND m.resource = v.resource AND m.action = v.action);

DELETE FROM public.role_permission_matrix
WHERE (role, resource, action) IN (
  ('Warehouse', 'clients', 'view'), ('Warehouse', 'quotes', 'view'),
  ('Warehouse', 'financials', 'view'), ('Warehouse', 'reports', 'view'),
  ('Warehouse', 'devices', 'view'), ('Warehouse', 'vendors', 'manage'),
  ('Warehouse', 'subcontractors', 'viewCost'),
  ('Accountant', 'scheduling', 'view'), ('Accountant', 'scheduling', 'viewAll'),
  ('Accountant', 'devices', 'view'));

-- ── Self-check ───────────────────────────────────────────────────────────────
DO $chk$
DECLARE v_n int; v_missing text;
BEGIN
  SELECT string_agg(m.role, ', ') INTO v_missing FROM public.role_permission_matrix m
  WHERE m.resource = 'clients' AND m.action = 'view'
    AND NOT EXISTS (SELECT 1 FROM public.role_permission_matrix s WHERE s.role = m.role AND s.resource = 'sites' AND s.action = 'view');
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION '0158: clients:view without sites:view: %', v_missing; END IF;

  IF EXISTS (SELECT 1 FROM public.role_permission_matrix WHERE role = 'Warehouse'
             AND (resource, action) IN (('quotes','view'), ('clients','view'), ('financials','view'),
                                        ('projects','viewCost'), ('reports','view'), ('devices','view'))) THEN
    RAISE EXCEPTION '0158: Warehouse still holds a removed cell';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.role_permission_matrix WHERE role = 'Warehouse' AND resource = 'sites' AND action = 'view')
     OR NOT EXISTS (SELECT 1 FROM public.role_permission_matrix WHERE role = 'Warehouse' AND resource = 'projects' AND action = 'view') THEN
    RAISE EXCEPTION '0158: Warehouse lost sites or projects';
  END IF;

  SELECT count(*) INTO v_n FROM public.permission_audit
  WHERE reason LIKE 'PERM-GRANULAR-1 Step 3%(migration 0158)%';
  IF v_n <> 22 THEN RAISE EXCEPTION '0158: expected 22 audit rows, found %', v_n; END IF;
END $chk$;

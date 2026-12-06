-- PERM-GRANULAR-1 Step 3 addendum (Jay, 2026-12-06) — the three stock tasks get their
-- own named switches, and the two that can make stock disappear record WHO, WHEN and a
-- MANDATORY REASON.
--
-- Switches (each grantable per role and per person; Jay can take one away without the
-- others):
--   inventory:delete         — delete a part from the catalogue           (unchanged)
--   inventory:adjustStock    — add or remove stock manually (manual add, delete a unit)
--   inventory:reverseReceipt — reverse a received PO
-- 0158 had used inventory:manage and purchaseOrders:delete for the last two; Warehouse's
-- grants move to the named switches (Admin holds every cell). "Remove a unit" was
-- inventory:delete, held only by Admin and Warehouse, so moving it under adjustStock
-- changes nobody's abilities.
--
-- stock_adjustments — append-only record of every manual add, manual removal and receipt
-- reversal: who (actor_id, actor_name), when (created_at), what (kind, product, quantity,
-- stock rows, PO number) and why (reason: required, non-blank). Signed-in users can only
-- INSERT a row that names themselves, for a task they hold the switch for; nobody can
-- UPDATE or DELETE (an audit row a user can remove is not an audit row, §5). Readable by
-- whoever can see Inventory.
--
-- Data: role_permission_matrix 339 → 341 (+4 grants, −2 Warehouse rows moved),
-- permission_audit 165 → 169 (+4). New table stock_adjustments (0 rows). No existing
-- row of any other table is changed.

-- ── Switches ─────────────────────────────────────────────────────────────────
INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('Admin', 'inventory', 'adjustStock'),
  ('Admin', 'inventory', 'reverseReceipt'),
  ('Warehouse', 'inventory', 'adjustStock'),
  ('Warehouse', 'inventory', 'reverseReceipt')
ON CONFLICT DO NOTHING;

DELETE FROM public.role_permission_matrix
WHERE (role, resource, action) IN (('Warehouse', 'inventory', 'manage'),
                                   ('Warehouse', 'purchaseOrders', 'delete'));

INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'Warehouse', 'inventory', 'adjustStock', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 addendum (migration 0159): Jay — add or remove stock manually is its own switch, inventory:adjustStock (replaces the inventory:manage grant of 0158). Granted to Warehouse as Jay said.'),
  (NULL, 'Warehouse', 'inventory', 'reverseReceipt', 'role_baseline_grant', NULL, 'granted',
   'PERM-GRANULAR-1 Step 3 addendum (migration 0159): Jay — reverse a received PO is its own switch, inventory:reverseReceipt (replaces the purchaseOrders:delete grant of 0158). Granted to Warehouse as Jay said.'),
  (NULL, 'Warehouse', 'inventory', 'manage', 'role_baseline_revoke', 'granted', NULL,
   'PERM-GRANULAR-1 Step 3 addendum (migration 0159): moved to inventory:adjustStock (Jay named the switch); Warehouse keeps the ability.'),
  (NULL, 'Warehouse', 'purchaseOrders', 'delete', 'role_baseline_revoke', 'granted', NULL,
   'PERM-GRANULAR-1 Step 3 addendum (migration 0159): moved to inventory:reverseReceipt (Jay named the switch); Warehouse keeps the ability.');

-- ── The record ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stock_adjustments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('manual_add', 'manual_remove', 'receipt_reversal')),
  product_id  uuid REFERENCES public.inventory_products(id) ON DELETE SET NULL,
  product_label text,                    -- snapshot: survives a part being deleted
  quantity    numeric NOT NULL,
  stock_ids   uuid[] NOT NULL DEFAULT '{}',
  po_number   text,
  reason      text NOT NULL CHECK (length(btrim(reason)) >= 3),
  actor_id    uuid NOT NULL DEFAULT auth.uid(),
  actor_name  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_adjustments_product_idx ON public.stock_adjustments(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_adjustments_created_idx ON public.stock_adjustments(created_at DESC);

ALTER TABLE public.stock_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stock_adjustments_select ON public.stock_adjustments;
CREATE POLICY stock_adjustments_select ON public.stock_adjustments FOR SELECT TO authenticated
  USING (public.nx_module_view('inventory'));

DROP POLICY IF EXISTS stock_adjustments_insert ON public.stock_adjustments;
CREATE POLICY stock_adjustments_insert ON public.stock_adjustments FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = auth.uid()
    AND CASE kind
          WHEN 'receipt_reversal' THEN public.nx_has_perm('inventory', 'reverseReceipt')
          ELSE public.nx_has_perm('inventory', 'adjustStock')
        END
  );
-- No UPDATE or DELETE policy, and the privileges are revoked too: append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON public.stock_adjustments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.stock_adjustments FROM anon;
GRANT SELECT, INSERT ON public.stock_adjustments TO authenticated;

-- ── Self-check ───────────────────────────────────────────────────────────────
DO $chk$
BEGIN
  IF has_table_privilege('authenticated', 'public.stock_adjustments', 'DELETE')
     OR has_table_privilege('authenticated', 'public.stock_adjustments', 'UPDATE') THEN
    RAISE EXCEPTION '0159: stock_adjustments is not append-only';
  END IF;
  IF EXISTS (SELECT 1 FROM public.role_permission_matrix WHERE role = 'Warehouse'
             AND (resource, action) IN (('inventory','manage'), ('purchaseOrders','delete'))) THEN
    RAISE EXCEPTION '0159: Warehouse still holds the 0158 placeholder cells';
  END IF;
  IF (SELECT count(*) FROM public.role_permission_matrix WHERE role = 'Warehouse' AND resource = 'inventory'
      AND action IN ('delete', 'adjustStock', 'reverseReceipt')) <> 3 THEN
    RAISE EXCEPTION '0159: Warehouse must hold all three stock switches';
  END IF;
END $chk$;

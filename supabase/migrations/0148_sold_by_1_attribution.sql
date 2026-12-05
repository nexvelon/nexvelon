-- 0148_sold_by_1_attribution.sql
-- SOLD-BY-1 — who sold a service contract, and who signed off each commissioning check.
-- Design and findings: docs/SOLD_BY_1_ATTRIBUTION.md.
--
-- (A) SERVICE CONTRACTS — "sold by" is the owner.
--   • service_contracts.sold_by (uuid → profiles, ON DELETE SET NULL): who sold it. Set at
--     creation (the form defaults to the person entering it, editable). After that only an Admin
--     can change it, and every change is audited (activity_log, changes.sold_by).
--   • A contract is visible to: Admin, the person in sold_by, and anyone it is explicitly shared
--     with (service_contract_assignments: a person or a role). NOTHING ELSE — not the person who
--     keyed it in, not others holding the same site, not records·viewAll. This is deliberately
--     tighter than every other record type: it is the recurring-revenue and commission book.
--   • nx_can_see_contract follows, so lines, invoices links, credits, late fees and the
--     contract's activity follow too.
--   • nx_create_service_contract(contract, lines): creates a contract and its lines in one step.
--     Needed because whoever enters a contract sold by someone else can't see it afterwards, so
--     they could not add its lines in a second request.
--
-- (B) COMMISSIONING ITEMS — who completed each check, and when.
--   • commissioning_items.completed_by / completed_at, stamped by the database when an item's
--     result is set (pass / fail / n/a) — from the signed-in user and the clock, never from the
--     request. Setting it back to pending clears them. Only an Admin can change them directly;
--     every change is audited (changes.signed_off).
--   • Items completed before this migration keep NULL: shown as "not recorded". Nothing is
--     backfilled — a fabricated sign-off on a fire system is worse than an absent one.
--   • Visibility of commissioning items is unchanged.
--
-- ROWS: service_contracts has 0 rows and commissioning_items has 0 rows (checked 2026-12-05),
-- so no existing record gets a value. The checks at the end re-assert both counts are unchanged
-- in shape (no row gains a seller or a signer from this migration).

BEGIN;

-- ════════════════════════════ (A) SERVICE CONTRACTS ════════════════════════════

ALTER TABLE public.service_contracts
  ADD COLUMN IF NOT EXISTS sold_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS service_contracts_sold_by_idx ON public.service_contracts (sold_by);

-- Per-contract sharing — the same shape as site_assignments / client_assignments.
CREATE TABLE IF NOT EXISTS public.service_contract_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.service_contracts(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_contract_assignments_one_principal_chk CHECK ((user_id IS NULL) <> (role IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS service_contract_assignments_contract_user_uniq
  ON public.service_contract_assignments (contract_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS service_contract_assignments_contract_role_uniq
  ON public.service_contract_assignments (contract_id, role) WHERE role IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_contract_assignments_user_idx ON public.service_contract_assignments (user_id);
CREATE INDEX IF NOT EXISTS service_contract_assignments_role_idx ON public.service_contract_assignments (role);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_contract_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_contract_assignments TO service_role;
ALTER TABLE public.service_contract_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY service_contract_assignments_select_own_or_admin ON public.service_contract_assignments
  FOR SELECT TO authenticated
  USING (public.is_admin() OR user_id = auth.uid()
         OR role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()));
CREATE POLICY service_contract_assignments_admin_write ON public.service_contract_assignments
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.nx_visible_contract_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.contract_id
  FROM public.service_contract_assignments a
  JOIN public.profiles p ON p.id = auth.uid() AND p.status = 'Active'
  WHERE a.user_id = p.id OR a.role = p.role
$$;

-- Admin, the seller (an active user), or a share. No site test, no viewAll, no creator.
CREATE OR REPLACE FUNCTION public.nx_can_see_contract(p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.service_contracts c
    WHERE c.id = p_contract
      AND ((c.sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
           OR c.id IN (SELECT public.nx_visible_contract_ids()))
  )
$$;

REVOKE ALL ON FUNCTION public.nx_visible_contract_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_visible_contract_ids() TO authenticated, service_role;

-- The contract policies test the row itself (no lookup by id), so they hold inside INSERT/UPDATE.
DROP POLICY IF EXISTS service_contracts_scope_select ON public.service_contracts;
DROP POLICY IF EXISTS service_contracts_scope_write ON public.service_contracts;
DROP POLICY IF EXISTS service_contracts_scope_insert ON public.service_contracts;
DROP POLICY IF EXISTS service_contracts_scope_update ON public.service_contracts;
DROP POLICY IF EXISTS service_contracts_scope_delete ON public.service_contracts;
CREATE POLICY service_contracts_scope_select ON public.service_contracts FOR SELECT TO authenticated
  USING (public.is_admin()
         OR (sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
         OR id IN (SELECT public.nx_visible_contract_ids()));
-- Changing or deleting a contract also needs financials:edit (as the app already requires), so a
-- seller who can see their contract can't reprice it through the API.
CREATE POLICY service_contracts_scope_update ON public.service_contracts FOR UPDATE TO authenticated
  USING (public.is_admin()
         OR (public.nx_has_perm('financials', 'edit')
             AND ((sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
                  OR id IN (SELECT public.nx_visible_contract_ids()))))
  WITH CHECK (public.is_admin()
         OR (public.nx_has_perm('financials', 'edit')
             AND ((sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
                  OR id IN (SELECT public.nx_visible_contract_ids()))));
CREATE POLICY service_contracts_scope_delete ON public.service_contracts FOR DELETE TO authenticated
  USING (public.is_admin()
         OR (public.nx_has_perm('financials', 'edit')
             AND ((sold_by = auth.uid() AND public.nx_app_role() IS NOT NULL)
                  OR id IN (SELECT public.nx_visible_contract_ids()))));
-- A direct insert is allowed only as your own sale, on a client/site you can see. Entering a
-- contract sold by someone else goes through nx_create_service_contract.
CREATE POLICY service_contracts_scope_insert ON public.service_contracts FOR INSERT TO authenticated
  WITH CHECK (public.is_admin()
              OR (created_by = auth.uid() AND sold_by = auth.uid()
                  AND public.nx_has_perm('financials', 'edit')
                  AND public.nx_can_see_client(client_id)
                  AND (site_id IS NULL OR public.nx_can_see_site(site_id))));

-- Only an Admin changes the seller; every set/change is audited.
CREATE OR REPLACE FUNCTION public.nx_sold_by_is_admin_only()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.sold_by IS DISTINCT FROM OLD.sold_by
     AND auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an Admin can change who sold a service contract.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.nx_sold_by_is_admin_only() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS service_contracts_sold_by_fixed ON public.service_contracts;
CREATE TRIGGER service_contracts_sold_by_fixed BEFORE UPDATE ON public.service_contracts
  FOR EACH ROW EXECUTE FUNCTION public.nx_sold_by_is_admin_only();

CREATE OR REPLACE FUNCTION public.nx_audit_sold_by()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.sold_by IS DISTINCT FROM OLD.sold_by THEN
    INSERT INTO public.activity_log (entity_type, entity_id, action, changes, actor_id, entity_label, parent_type, parent_id)
    VALUES ('service_contract', NEW.id, 'update',
            jsonb_build_object('sold_by', jsonb_build_object(
              'from', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.sold_by::text END,
              'to', NEW.sold_by::text)),
            auth.uid(), NEW.name, 'client', NEW.client_id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.nx_audit_sold_by() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS service_contracts_audit_sold_by ON public.service_contracts;
CREATE TRIGGER service_contracts_audit_sold_by AFTER INSERT OR UPDATE OF sold_by ON public.service_contracts
  FOR EACH ROW EXECUTE FUNCTION public.nx_audit_sold_by();

-- Create a contract and its lines in one step. The caller needs financials:edit (or
-- quotes:convert for a conversion), must see the client and site, and the seller must be an
-- active user. created_by / updated_by are always the caller.
CREATE OR REPLACE FUNCTION public.nx_create_service_contract(p_contract jsonb, p_lines jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_me uuid := auth.uid();
  v_row jsonb;
  v_id uuid;
  v_cols text;
  v_client uuid := (p_contract->>'client_id')::uuid;
  v_site uuid := nullif(p_contract->>'site_id', '')::uuid;
  v_seller uuid := nullif(p_contract->>'sold_by', '')::uuid;
BEGIN
  IF v_me IS NULL OR public.nx_app_role() IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in.' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.nx_has_perm('financials', 'edit') OR public.nx_has_perm('quotes', 'convert')) THEN
    RAISE EXCEPTION 'You don''t have permission to create service contracts.' USING ERRCODE = '42501';
  END IF;
  IF v_client IS NULL OR NOT public.nx_can_see_client(v_client) THEN
    RAISE EXCEPTION 'You can''t add a contract to that client.' USING ERRCODE = '42501';
  END IF;
  IF v_site IS NOT NULL AND NOT public.nx_can_see_site(v_site) THEN
    RAISE EXCEPTION 'You can''t add a contract to that site.' USING ERRCODE = '42501';
  END IF;
  IF v_seller IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_seller AND status = 'Active') THEN
    RAISE EXCEPTION 'Choose who sold this contract (an active user).' USING ERRCODE = '22023';
  END IF;

  v_id := coalesce(nullif(p_contract->>'id', '')::uuid, gen_random_uuid());
  v_row := p_contract || jsonb_build_object('id', v_id, 'created_by', v_me, 'updated_by', v_me);
  SELECT string_agg(quote_ident(k), ', ') INTO v_cols
  FROM jsonb_object_keys(v_row) k
  WHERE k IN (SELECT column_name FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'service_contracts')
    AND k NOT IN ('created_at', 'updated_at');
  EXECUTE format('INSERT INTO public.service_contracts (%s) SELECT %s FROM jsonb_populate_record(NULL::public.service_contracts, $1)',
                 v_cols, v_cols) USING v_row;

  IF p_lines IS NOT NULL AND jsonb_typeof(p_lines) = 'array' AND jsonb_array_length(p_lines) > 0 THEN
    INSERT INTO public.service_contract_lines (contract_id, description, amount, sort_order)
    SELECT v_id, l->>'description', (l->>'amount')::numeric, coalesce((l->>'sort_order')::int, (ord - 1)::int)
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(l, ord);
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.nx_create_service_contract(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_create_service_contract(jsonb, jsonb) TO authenticated, service_role;

-- ═══════════════════════ (B) COMMISSIONING SIGN-OFF ═══════════════════════════

ALTER TABLE public.commissioning_items
  ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

-- Stamped from the session and the clock, whatever the request sent.
CREATE OR REPLACE FUNCTION public.nx_stamp_commissioning_signoff()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.result <> 'pending' THEN
      NEW.completed_by := auth.uid(); NEW.completed_at := now();
    ELSE
      NEW.completed_by := NULL; NEW.completed_at := NULL;
    END IF;
  ELSIF NEW.result IS DISTINCT FROM OLD.result THEN
    IF NEW.result = 'pending' THEN
      NEW.completed_by := NULL; NEW.completed_at := NULL;
    ELSE
      NEW.completed_by := auth.uid(); NEW.completed_at := now();
    END IF;
  ELSIF (NEW.completed_by IS DISTINCT FROM OLD.completed_by OR NEW.completed_at IS DISTINCT FROM OLD.completed_at)
        AND auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an Admin can change who signed off a commissioning check.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.nx_stamp_commissioning_signoff() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS commissioning_items_stamp_signoff ON public.commissioning_items;
CREATE TRIGGER commissioning_items_stamp_signoff BEFORE INSERT OR UPDATE ON public.commissioning_items
  FOR EACH ROW EXECUTE FUNCTION public.nx_stamp_commissioning_signoff();

CREATE OR REPLACE FUNCTION public.nx_audit_commissioning_signoff()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_project uuid;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.completed_at IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND (NEW.completed_by IS DISTINCT FROM OLD.completed_by
                               OR NEW.completed_at IS DISTINCT FROM OLD.completed_at)) THEN
    SELECT r.project_id INTO v_project FROM public.commissioning_runs r WHERE r.id = NEW.run_id;
    INSERT INTO public.activity_log (entity_type, entity_id, action, changes, actor_id, entity_label, parent_type, parent_id)
    VALUES ('commissioning_item', NEW.id, 'update',
            jsonb_build_object('signed_off', jsonb_build_object(
              'from', CASE WHEN TG_OP = 'INSERT' OR OLD.completed_at IS NULL THEN NULL
                           ELSE coalesce(OLD.completed_by::text, 'not recorded') || ' at ' || OLD.completed_at::text END,
              'to', CASE WHEN NEW.completed_at IS NULL THEN NULL
                         ELSE coalesce(NEW.completed_by::text, 'not recorded') || ' at ' || NEW.completed_at::text END)),
            auth.uid(), NEW.description, CASE WHEN v_project IS NULL THEN NULL ELSE 'project' END, v_project);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.nx_audit_commissioning_signoff() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS commissioning_items_audit_signoff ON public.commissioning_items;
CREATE TRIGGER commissioning_items_audit_signoff AFTER INSERT OR UPDATE ON public.commissioning_items
  FOR EACH ROW EXECUTE FUNCTION public.nx_audit_commissioning_signoff();

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_n int; v_src text;
BEGIN
  IF to_regclass('public.service_contract_assignments') IS NULL THEN
    RAISE EXCEPTION 'SOLD-BY-1 check: service_contract_assignments missing';
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'nx_can_see_contract';
  IF v_src ILIKE '%created_by%' OR v_src ILIKE '%nx_sees_all_on_sites%' OR v_src ILIKE '%site%'
     OR v_src NOT ILIKE '%sold_by%' THEN
    RAISE EXCEPTION 'SOLD-BY-1 check: nx_can_see_contract is not seller / share only';
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'service_contracts'
     AND cmd IN ('SELECT', 'UPDATE', 'DELETE')
     AND (coalesce(qual, '') ILIKE '%created_by%' OR coalesce(qual, '') ILIKE '%nx_sees_all_on_sites%'
          OR coalesce(qual, '') ILIKE '%nx_can_see_site%');
  IF v_n <> 0 THEN RAISE EXCEPTION 'SOLD-BY-1 check: a contract read policy still uses creator / site / viewAll'; END IF;
  SELECT count(*) INTO v_n FROM public.service_contracts WHERE sold_by IS NOT NULL;
  IF v_n <> 0 THEN RAISE EXCEPTION 'SOLD-BY-1 check: % contracts were given a seller by the migration', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.commissioning_items WHERE completed_by IS NOT NULL OR completed_at IS NOT NULL;
  IF v_n <> 0 THEN RAISE EXCEPTION 'SOLD-BY-1 check: % commissioning items were given a sign-off by the migration', v_n; END IF;
  SELECT count(*) INTO v_n FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
    ('service_contracts_sold_by_fixed', 'service_contracts_audit_sold_by',
     'commissioning_items_stamp_signoff', 'commissioning_items_audit_signoff');
  IF v_n <> 4 THEN RAISE EXCEPTION 'SOLD-BY-1 check: expected 4 triggers, found %', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse (NOT run) ─────────────────────────────────────────────────────────
--   DROP the four triggers and their functions; DROP FUNCTION nx_create_service_contract;
--   restore 0143's nx_can_see_contract and service_contracts_scope_select / _write;
--   DROP FUNCTION nx_visible_contract_ids; DROP TABLE service_contract_assignments (export first);
--   ALTER TABLE service_contracts DROP COLUMN sold_by; ALTER TABLE commissioning_items
--   DROP COLUMN completed_by, DROP COLUMN completed_at (sign-offs are lost — export first).

-- 0147_scope4_client_grants.sql
-- SCOPE-4 — a client belongs to the company, not to whoever entered it.
-- Design and findings: docs/SCOPE4_CLIENT_GRANTS.md.
--
-- BEFORE (SCOPE-3, 0145): a client was visible to "a site I hold, OR a client I created". The
-- second half was permanent — nothing could take a client away from its creator.
--
-- AFTER: a client is visible to "a site I hold, OR a grant on this client". Admin sees every
-- client. clients.created_by stays exactly as it is — a record of who entered the client — and
-- no longer grants anything.
--
-- WHAT THIS CHANGES:
--   • NEW table client_assignments — same shape as site_assignments (one person OR one role per
--     row). Admin-only writes; anyone may read the grants that apply to them.
--   • nx_visible_client_ids(): direct grants ∪ grants to the caller's role. Active users only.
--   • nx_can_see_client(): is_admin OR a visible site under the client OR a client grant. The
--     "created_by = auth.uid()" clause is REMOVED here and from clients_scope_select/_update.
--   • Trigger clients_grant_creator (AFTER INSERT, never on UPDATE): a non-Admin who creates a
--     client is given a client_assignments row for it, with one activity_log row (§5). It is an
--     ordinary row; an Admin removes it from "Who can see this client" and nothing re-grants it.
--   • clients_scope_insert is unchanged (creating still needs clients:create and created_by =
--     yourself). That is a permission to add, not a visibility rule.
--   • Backfill: a creator grant ONLY for clients with a non-null creator (all created since
--     SCOPE-3). At the time of writing there are 0 such clients: the 4 existing clients were
--     left with a blank creator by SCOPE-3 and get nothing here.
--
-- Tables with rows touched: client_assignments (new), activity_log (+1 per backfilled grant).
-- No existing table's columns or rows are modified.

BEGIN;

-- ── client_assignments (mirrors site_assignments, 0141) ───────────────────────
CREATE TABLE IF NOT EXISTS public.client_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  -- Exactly one principal: a person, or a role name (profiles.role values).
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_assignments_one_principal_chk CHECK ((user_id IS NULL) <> (role IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS client_assignments_client_user_uniq
  ON public.client_assignments (client_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS client_assignments_client_role_uniq
  ON public.client_assignments (client_id, role) WHERE role IS NOT NULL;
CREATE INDEX IF NOT EXISTS client_assignments_user_idx ON public.client_assignments (user_id);
CREATE INDEX IF NOT EXISTS client_assignments_role_idx ON public.client_assignments (role);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_assignments TO service_role;
ALTER TABLE public.client_assignments ENABLE ROW LEVEL SECURITY;
-- Anyone signed in may read the grants that apply to THEM; only an Admin writes. A rep can't
-- grant themselves a client, whatever the app does.
CREATE POLICY client_assignments_select_own_or_admin ON public.client_assignments FOR SELECT TO authenticated
  USING (public.is_admin() OR user_id = auth.uid()
         OR role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()));
CREATE POLICY client_assignments_admin_write ON public.client_assignments FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ── The resolver ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_visible_client_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ca.client_id
  FROM public.client_assignments ca
  JOIN public.profiles p ON p.id = auth.uid() AND p.status = 'Active'
  WHERE ca.user_id = p.id OR ca.role = p.role
$$;

-- A site I hold, OR a grant on this client. created_by no longer appears.
CREATE OR REPLACE FUNCTION public.nx_can_see_client(p_client uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.sites s
      WHERE s.client_id = p_client AND s.id IN (SELECT public.nx_visible_site_ids())
    )
    OR (p_client IS NOT NULL AND p_client IN (SELECT public.nx_visible_client_ids()))
$$;

REVOKE ALL ON FUNCTION public.nx_visible_client_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_visible_client_ids() TO authenticated, service_role;

-- ── Clients policies: the creator clause is removed ───────────────────────────
-- (A rep's INSERT … RETURNING is now refused — the grant is written by the AFTER trigger, after
-- the RETURNING check. The app inserts without RETURNING and reads the row back, as it already
-- does for sites since SCOPE-3.)
DROP POLICY IF EXISTS clients_scope_select ON public.clients;
DROP POLICY IF EXISTS clients_scope_update ON public.clients;
CREATE POLICY clients_scope_select ON public.clients FOR SELECT TO authenticated
  USING (public.nx_can_see_client(id));
CREATE POLICY clients_scope_update ON public.clients FOR UPDATE TO authenticated
  USING (public.nx_can_see_client(id)) WITH CHECK (public.nx_can_see_client(id));
-- clients_scope_insert (0145) and clients_scope_delete (nx_can_see_client) are unchanged.

-- ── Creating a client grants it to the creator — once, on INSERT only ─────────
CREATE OR REPLACE FUNCTION public.nx_grant_client_to_creator()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.created_by IS NOT NULL
     AND NEW.created_by = auth.uid()
     AND NOT public.is_admin()                      -- an Admin sees every client already
     AND NOT EXISTS (SELECT 1 FROM public.client_assignments ca
                     WHERE ca.client_id = NEW.id AND ca.user_id = NEW.created_by) THEN
    INSERT INTO public.client_assignments (client_id, user_id, created_by)
    VALUES (NEW.id, NEW.created_by, NEW.created_by);
    -- §5: the automatic grant is audited like a grant made from the page.
    INSERT INTO public.activity_log (entity_type, entity_id, action, changes, actor_id, entity_label)
    VALUES ('client', NEW.id, 'update',
            jsonb_build_object('client_access', jsonb_build_object(
              'from', NULL, 'to', 'granted user:' || NEW.created_by::text || ' (created this client)')),
            NEW.created_by, NEW.name);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.nx_grant_client_to_creator() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clients_grant_creator ON public.clients;
CREATE TRIGGER clients_grant_creator AFTER INSERT ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.nx_grant_client_to_creator();

-- ── Backfill: clients with a recorded creator only ────────────────────────────
-- Every client with a non-null creator was created since SCOPE-3 (0145 verified all 4 then-
-- existing clients had none). Admins are skipped (they see everything). The 4 blank clients get
-- nothing.
DO $bf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.id, c.name, c.created_by FROM public.clients c
    JOIN public.profiles p ON p.id = c.created_by
    WHERE c.created_by IS NOT NULL AND p.role <> 'Admin'
      AND NOT EXISTS (SELECT 1 FROM public.client_assignments ca
                      WHERE ca.client_id = c.id AND ca.user_id = c.created_by)
  LOOP
    INSERT INTO public.client_assignments (client_id, user_id, created_by)
    VALUES (r.id, r.created_by, NULL);
    INSERT INTO public.activity_log (entity_type, entity_id, action, changes, actor_id, entity_label)
    VALUES ('client', r.id, 'update',
            jsonb_build_object('client_access', jsonb_build_object(
              'from', NULL, 'to', 'granted user:' || r.created_by::text || ' (created this client; SCOPE-4 backfill)')),
            NULL, r.name);
  END LOOP;
END $bf$;

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_n int; v_src text;
BEGIN
  IF to_regclass('public.client_assignments') IS NULL THEN
    RAISE EXCEPTION 'SCOPE-4 check: client_assignments missing';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.client_assignments'::regclass) THEN
    RAISE EXCEPTION 'SCOPE-4 check: client_assignments has no row security';
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'nx_can_see_client';
  IF v_src ILIKE '%created_by%' OR v_src NOT ILIKE '%nx_visible_client_ids%' THEN
    RAISE EXCEPTION 'SCOPE-4 check: nx_can_see_client still uses the creator, or ignores client grants';
  END IF;
  SELECT count(*) INTO v_n FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'clients'
     AND policyname IN ('clients_scope_select', 'clients_scope_update')
     AND (coalesce(qual, '') ILIKE '%created_by%' OR coalesce(with_check, '') ILIKE '%created_by%');
  IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-4 check: a clients visibility policy still uses created_by'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'clients_grant_creator' AND NOT tgisinternal
                 AND tgrelid = 'public.clients'::regclass) THEN
    RAISE EXCEPTION 'SCOPE-4 check: clients_grant_creator trigger missing';
  END IF;
  -- The blank-creator clients have no grant.
  SELECT count(*) INTO v_n FROM public.client_assignments ca
    JOIN public.clients c ON c.id = ca.client_id WHERE c.created_by IS NULL;
  IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-4 check: % grants on clients with no creator', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse (NOT run) ─────────────────────────────────────────────────────────
--   DROP TRIGGER clients_grant_creator ON clients; DROP FUNCTION nx_grant_client_to_creator();
--   restore 0145's nx_can_see_client and clients_scope_select / _update (with the creator clause);
--   DROP FUNCTION nx_visible_client_ids(); DROP TABLE client_assignments (its grants are lost —
--   export them first; keep the activity_log rows).

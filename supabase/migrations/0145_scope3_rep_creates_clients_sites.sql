-- 0145_scope3_rep_creates_clients_sites.sql
-- SCOPE-3 — Sales Reps create their own clients and sites. Design and Jay's decisions:
-- docs/SCOPE3_CREATE_CLIENTS_SITES.md.
--
-- JAY'S DECISIONS (2026-12-04):
--   1c. The creator stays BLANK on all 4 existing clients and all 6 existing sites. Nothing is
--       backfilled: "created by unknown" is true, "created by Jay" would be a guess on two of
--       the four. A blank never equals auth.uid(), so no existing record can become visible to
--       a rep through this migration.
--   1d. One "edit clients" permission covers anything the user can see, created or granted.
--   1e. No duplicate-client warning.
--
-- WHAT THIS CHANGES:
--   • sites: NEW column created_by (uuid → profiles, ON DELETE SET NULL). No default; the 6
--     existing rows stay NULL. (clients.created_by already exists; its 4 rows stay NULL.)
--   • New permissions, in the matrix (editable per role from Users & Permissions):
--       clients:create — already existed, Admin only; now also granted to Sales Rep;
--       sites:create   — new `sites` resource; Admin holds every cell, Sales Rep holds create.
--     One permission_audit row per grant (§5).
--   • nx_has_perm(resource, action): the matrix + per-user overrides, read by the database so a
--     direct API call obeys the same switch as the app.
--   • Clients: visible to "a site I hold OR a client I created" (nx_can_see_client and the
--     clients policies). A rep with clients:create may insert a client whose creator is themself.
--   • Sites: a rep with sites:create may insert a site, on a client they can see, whose creator
--     is themself. A trigger then gives the creator the site in site_assignments — the same
--     table the "Who can see this site" picker writes, so Jay can remove it there.
--   • The creator of a client or site can't be changed except by an Admin (a rep could otherwise
--     claim a client and keep it after losing its sites).
--   • nx_next_client_code / nx_next_site_code: the next code across ALL clients/sites. The app's
--     MAX+1 ran under row security, so a rep (who sees no clients) computed C-IS-2026-0001 —
--     already taken, and client_code is UNIQUE.
--
-- Tables with rows touched: sites (column added, no row updated), role_permission_matrix (+13
-- rows), permission_audit (+13 rows). No row of clients, sites or site_assignments is updated.

BEGIN;

-- ── Creator on sites (existing rows stay NULL) ────────────────────────────────
ALTER TABLE public.sites
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ── Permission check in the database ──────────────────────────────────────────
-- Same resolution as the app's can(): Active Admin always; otherwise an active profile, no
-- active 'denied' override, and either an active 'granted' override or the role's matrix row.
CREATE OR REPLACE FUNCTION public.nx_has_perm(p_resource text, p_action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR (
    public.nx_app_role() IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.user_permission_overrides o
                    WHERE o.user_id = auth.uid() AND o.resource = p_resource AND o.action = p_action
                      AND o.state = 'denied' AND o.revoked_at IS NULL)
    AND (
      EXISTS (SELECT 1 FROM public.user_permission_overrides o
              WHERE o.user_id = auth.uid() AND o.resource = p_resource AND o.action = p_action
                AND o.state = 'granted' AND o.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.role_permission_matrix m
                 WHERE m.role = public.nx_app_role() AND m.resource = p_resource AND m.action = p_action)
    )
  )
$$;

-- ── Clients: a site I hold, OR a client I created ─────────────────────────────
CREATE OR REPLACE FUNCTION public.nx_can_see_client(p_client uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.sites s
      WHERE s.client_id = p_client AND s.id IN (SELECT public.nx_visible_site_ids())
    )
    OR (public.nx_app_role() IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.clients c WHERE c.id = p_client AND c.created_by = auth.uid()
    ))
$$;

-- The creator test is also written on the row itself (created_by = auth.uid()) so an INSERT …
-- RETURNING can see the row it just wrote (the function looks the client up by id, and the new
-- row isn't there yet when the check runs).
DROP POLICY IF EXISTS clients_scope_select ON public.clients;
DROP POLICY IF EXISTS clients_scope_insert ON public.clients;
DROP POLICY IF EXISTS clients_scope_update ON public.clients;
CREATE POLICY clients_scope_select ON public.clients FOR SELECT TO authenticated
  USING (public.nx_can_see_client(id)
         OR (created_by = auth.uid() AND public.nx_app_role() IS NOT NULL));
CREATE POLICY clients_scope_insert ON public.clients FOR INSERT TO authenticated
  WITH CHECK (public.is_admin()
              OR (created_by = auth.uid() AND public.nx_has_perm('clients', 'create')));
CREATE POLICY clients_scope_update ON public.clients FOR UPDATE TO authenticated
  USING (public.nx_can_see_client(id))
  WITH CHECK (public.nx_can_see_client(id)
              OR (created_by = auth.uid() AND public.nx_app_role() IS NOT NULL));
-- clients_scope_delete stays nx_can_see_client(id) (now includes the creator).

-- ── Sites: a rep may create one on a client they can see ──────────────────────
DROP POLICY IF EXISTS sites_scope_insert ON public.sites;
CREATE POLICY sites_scope_insert ON public.sites FOR INSERT TO authenticated
  WITH CHECK (public.is_admin()
              OR (created_by = auth.uid()
                  AND public.nx_has_perm('sites', 'create')
                  AND public.nx_can_see_client(client_id)));
-- sites_scope_select / _update are unchanged: a site is visible through site_assignments, which
-- the trigger below fills for the creator.

-- ── The creator holds the site they create (same table as the picker) ─────────
CREATE OR REPLACE FUNCTION public.nx_grant_site_to_creator()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.created_by IS NOT NULL
     AND NEW.created_by = auth.uid()
     AND NOT public.is_admin()                      -- an Admin sees every site already
     AND NOT EXISTS (SELECT 1 FROM public.site_assignments sa
                     WHERE sa.site_id = NEW.id AND sa.user_id = NEW.created_by) THEN
    INSERT INTO public.site_assignments (site_id, user_id, created_by)
    VALUES (NEW.id, NEW.created_by, NEW.created_by);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.nx_grant_site_to_creator() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sites_grant_creator ON public.sites;
CREATE TRIGGER sites_grant_creator AFTER INSERT ON public.sites
  FOR EACH ROW EXECUTE FUNCTION public.nx_grant_site_to_creator();

-- ── Only an Admin can change who created a client or site ─────────────────────
CREATE OR REPLACE FUNCTION public.nx_creator_is_fixed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by
     AND auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an Admin can change who created this record.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.nx_creator_is_fixed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clients_creator_fixed ON public.clients;
CREATE TRIGGER clients_creator_fixed BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.nx_creator_is_fixed();
DROP TRIGGER IF EXISTS sites_creator_fixed ON public.sites;
CREATE TRIGGER sites_creator_fixed BEFORE UPDATE ON public.sites
  FOR EACH ROW EXECUTE FUNCTION public.nx_creator_is_fixed();

-- ── Codes counted across ALL clients / sites (row security would hide most) ───
CREATE OR REPLACE FUNCTION public.nx_next_client_code(p_prefix text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v int;
BEGIN
  IF NOT public.nx_has_perm('clients', 'create') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(MAX(CAST(SUBSTRING(client_code FROM '-(\d+)$') AS integer)), 0) + 1 INTO v
  FROM public.clients
  WHERE client_code LIKE p_prefix || '%' AND client_code ~ '-\d+$';
  RETURN p_prefix || lpad(v::text, 4, '0');
END $$;

CREATE OR REPLACE FUNCTION public.nx_next_site_code(p_prefix text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v int;
BEGIN
  IF NOT public.nx_has_perm('sites', 'create') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(MAX(CAST(SUBSTRING(site_code FROM '-(\d+)$') AS integer)), 0) + 1 INTO v
  FROM public.sites
  WHERE site_code LIKE p_prefix || '%' AND site_code ~ '-\d+$';
  RETURN p_prefix || lpad(v::text, 3, '0');
END $$;

REVOKE ALL ON FUNCTION public.nx_has_perm(text, text), public.nx_next_client_code(text),
  public.nx_next_site_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_has_perm(text, text), public.nx_next_client_code(text),
  public.nx_next_site_code(text) TO authenticated, service_role;

-- ── The permissions (editable per role; audited) ──────────────────────────────
INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT 'Admin', 'sites', a
FROM unnest(ARRAY['view','create','edit','delete','approve','convert','viewMargin','viewInternal','viewCost','viewAll','manage']) a
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, 'Admin', 'sites', a, 'role_baseline_grant', NULL, 'granted',
       'SCOPE-3 (migration 0145): new `sites` resource (sites:create = may add a site); Admin holds every cell.'
FROM unnest(ARRAY['view','create','edit','delete','approve','convert','viewMargin','viewInternal','viewCost','viewAll','manage']) a;

INSERT INTO public.role_permission_matrix (role, resource, action) VALUES
  ('SalesRep', 'clients', 'create'),
  ('SalesRep', 'sites', 'create')
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason) VALUES
  (NULL, 'SalesRep', 'clients', 'create', 'role_baseline_grant', NULL, 'granted',
   'SCOPE-3 (migration 0145): Sales Reps add their own clients. They see a client they created; existing clients (no recorded creator) stay hidden.'),
  (NULL, 'SalesRep', 'sites', 'create', 'role_baseline_grant', NULL, 'granted',
   'SCOPE-3 (migration 0145): Sales Reps add sites to clients they can see, and are given the site they add (site_assignments).');

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_missing text; v_n int;
BEGIN
  SELECT string_agg(f, ', ') INTO v_missing FROM unnest(ARRAY[
    'nx_has_perm','nx_can_see_client','nx_grant_site_to_creator','nx_creator_is_fixed',
    'nx_next_client_code','nx_next_site_code']) f
  WHERE NOT EXISTS (SELECT 1 FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace
                    WHERE n.nspname = 'public' AND pr.proname = f);
  IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'SCOPE-3 check: functions missing: %', v_missing; END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'created_by') THEN
    RAISE EXCEPTION 'SCOPE-3 check: sites.created_by missing';
  END IF;
  SELECT count(*) INTO v_n FROM pg_trigger
   WHERE tgname IN ('sites_grant_creator','clients_creator_fixed','sites_creator_fixed') AND NOT tgisinternal;
  IF v_n <> 3 THEN RAISE EXCEPTION 'SCOPE-3 check: expected 3 triggers, found %', v_n; END IF;

  -- Nothing backfilled: every pre-existing client and site still has no creator.
  SELECT count(*) INTO v_n FROM public.clients WHERE created_by IS NOT NULL;
  IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-3 check: % clients have a creator', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.sites WHERE created_by IS NOT NULL;
  IF v_n <> 0 THEN RAISE EXCEPTION 'SCOPE-3 check: % sites have a creator', v_n; END IF;

  SELECT count(*) INTO v_n FROM public.role_permission_matrix
   WHERE (role, resource, action) IN (('SalesRep','clients','create'), ('SalesRep','sites','create'));
  IF v_n <> 2 THEN RAISE EXCEPTION 'SCOPE-3 check: Sales Rep create grants missing'; END IF;
  SELECT count(*) INTO v_n FROM public.permission_audit WHERE reason LIKE 'SCOPE-3 (migration 0145)%';
  IF v_n <> 13 THEN RAISE EXCEPTION 'SCOPE-3 check: expected 13 audit rows, found %', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse (NOT run) ─────────────────────────────────────────────────────────
--   DROP TRIGGER sites_grant_creator, clients_creator_fixed, sites_creator_fixed;
--   restore 0141's nx_can_see_client and the clients_scope_* / sites_scope_insert policies;
--   DELETE FROM role_permission_matrix WHERE resource = 'sites'
--     OR (role = 'SalesRep' AND resource = 'clients' AND action = 'create'), with audit rows;
--   DROP FUNCTION nx_has_perm, nx_next_client_code, nx_next_site_code, nx_grant_site_to_creator,
--     nx_creator_is_fixed;  ALTER TABLE sites DROP COLUMN created_by (only once no site relies on it).

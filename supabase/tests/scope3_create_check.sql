-- SCOPE-3 — creating clients and sites, checked against the real database. Run INSIDE a
-- transaction that is ROLLED BACK: BEGIN; <0145 body without BEGIN/COMMIT, or nothing once
-- applied>; <this file>; ROLLBACK;  (the last statement raises the results, which also rolls back)
-- Fixture: R1 and R2 are new Sales Reps holding NO site. Jay is the real Admin. The 4 existing
-- clients and 6 existing sites are the live ones (no creator).
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c3000000-0000-4000-8000-000000000001', 'scope3-r1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R1","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c3000000-0000-4000-8000-000000000002', 'scope3-r2@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R2","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id IN ('c3000000-0000-4000-8000-000000000001','c3000000-0000-4000-8000-000000000002');
DELETE FROM public.site_assignments WHERE user_id IN ('c3000000-0000-4000-8000-000000000001','c3000000-0000-4000-8000-000000000002');
SELECT set_config('s3.pre_clients', (SELECT count(*)::text FROM public.clients), true), set_config('s3.pre_sites', (SELECT count(*)::text FROM public.sites), true);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id IN (SELECT id FROM public.clients WHERE created_by IS NULL)$q$ INTO v; PERFORM set_config('s3.r1_sees_existing_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_sees_existing_clients', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE created_by IS NULL$q$ INTO v; PERFORM set_config('s3.r1_sees_existing_sites', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_sees_existing_sites', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT public.nx_next_client_code('C-IS-2026-')$q$ INTO v; PERFORM set_config('s3.r1_next_client_code', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_next_client_code', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (id, name, created_by, client_code) VALUES ('d7000000-0000-4000-8000-000000000001', 'R1 Client', 'c3000000-0000-4000-8000-000000000001', 'C-IS-2026-9001') RETURNING id$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_create_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_create_client', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd7000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r1_sees_own_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_sees_own_client', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (id, name, created_by) VALUES ('d7000000-0000-4000-8000-000000000003', 'Forged', 'c3000000-0000-4000-8000-000000000002')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_create_client_as_r2', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_create_client_as_r2', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (name) VALUES ('No creator')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_create_client_no_creator', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_create_client_no_creator', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT public.nx_next_site_code('S-C-IS-2026-9001-')$q$ INTO v; PERFORM set_config('s3.r1_next_site_code', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_next_site_code', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (id, client_id, name, created_by) VALUES ('d8000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'R1 Site', 'c3000000-0000-4000-8000-000000000001')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_create_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_create_site', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE id = 'd8000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r1_holds_own_site', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_holds_own_site', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.site_assignments WHERE site_id = 'd8000000-0000-4000-8000-000000000001' AND user_id = 'c3000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r1_assignment_rows', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_assignment_rows', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (id, client_id, name, created_by) VALUES ('d8000000-0000-4000-8000-000000000004', 'd7000000-0000-4000-8000-000000000001', 'R1 Site B', 'c3000000-0000-4000-8000-000000000001') RETURNING id$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_create_site_returning', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_create_site_returning', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (client_id, name, created_by) SELECT id, 'Sneak', 'c3000000-0000-4000-8000-000000000001' FROM public.clients WHERE name ILIKE 'Top Tech%' LIMIT 1$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_site_on_existing_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_site_on_existing_client', 'blocked', true); END $d$;
RESET ROLE; SELECT set_config('s3.top_tech', (SELECT id::text FROM public.clients WHERE name ILIKE 'Top Tech%' LIMIT 1), true); SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (client_id, name, created_by) VALUES (current_setting('s3.top_tech')::uuid, 'Sneak', 'c3000000-0000-4000-8000-000000000001')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_site_on_existing_client_direct', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_site_on_existing_client_direct', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.contacts (client_id, first_name, last_name) VALUES ('d7000000-0000-4000-8000-000000000001', 'Pat', 'Own')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_contact_on_own_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_contact_on_own_client', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.clients SET name = 'R1 Client (edited)' WHERE id = 'd7000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_edit_own_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_edit_own_client', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.clients SET created_by = NULL WHERE id = 'd7000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_change_creator', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_change_creator', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.clients SET name = name WHERE id IN (SELECT id FROM public.clients WHERE created_by IS NULL)$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_edit_existing_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_edit_existing_client', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (id, name, created_by) VALUES ('d7000000-0000-4000-8000-000000000002', 'R2 Client', 'c3000000-0000-4000-8000-000000000002') RETURNING id$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r2_create_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_create_client', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (id, client_id, name, created_by) VALUES ('d8000000-0000-4000-8000-000000000002', 'd7000000-0000-4000-8000-000000000002', 'R2 Site', 'c3000000-0000-4000-8000-000000000002')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r2_create_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_create_site', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd7000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r2_sees_r1_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_sees_r1_client', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE id IN ('d8000000-0000-4000-8000-000000000001','d8000000-0000-4000-8000-000000000004')$q$ INTO v; PERFORM set_config('s3.r2_sees_r1_site', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_sees_r1_site', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (client_id, name, created_by) VALUES ('d7000000-0000-4000-8000-000000000001', 'Sneak', 'c3000000-0000-4000-8000-000000000002')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r2_site_on_r1_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_site_on_r1_client', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id IN (SELECT id FROM public.clients WHERE created_by IS NULL)$q$ INTO v; PERFORM set_config('s3.r2_sees_existing_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_sees_existing_clients', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd7000000-0000-4000-8000-000000000002'$q$ INTO v; PERFORM set_config('s3.r1_sees_r2_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_sees_r2_client', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients$q$ INTO v; PERFORM set_config('s3.admin_sees_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_sees_clients', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites$q$ INTO v; PERFORM set_config('s3.admin_sees_sites', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_sees_sites', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.site_assignments WHERE site_id = 'd8000000-0000-4000-8000-000000000003'$q$ INTO v; PERFORM set_config('s3.admin_new_site_assignments', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_new_site_assignments', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (id, client_id, name, created_by) VALUES ('d8000000-0000-4000-8000-000000000003', 'd7000000-0000-4000-8000-000000000001', 'Admin Site', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.admin_create_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_create_site', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.site_assignments WHERE site_id = 'd8000000-0000-4000-8000-000000000003'$q$ INTO v; PERFORM set_config('s3.admin_site_assignment_rows', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_site_assignment_rows', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$DELETE FROM public.site_assignments WHERE site_id = 'd8000000-0000-4000-8000-000000000001' AND user_id = 'c3000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.admin_remove_r1_from_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.admin_remove_r1_from_site', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE id = 'd8000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r1_after_removal_sees_site', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_after_removal_sees_site', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd7000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s3.r1_after_removal_sees_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_after_removal_sees_client', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE id = 'd8000000-0000-4000-8000-000000000003'$q$ INTO v; PERFORM set_config('s3.r1_sees_admin_site_on_own_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_sees_admin_site_on_own_client', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('c3000000-0000-4000-8000-000000000001', 'clients', 'create', 'denied', 'SCOPE-3 check');
DELETE FROM public.role_permission_matrix WHERE role = 'SalesRep' AND resource = 'sites' AND action = 'create';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (name, created_by) VALUES ('After deny', auth.uid())$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r1_denied_create_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_denied_create_client', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT public.nx_next_client_code('C-IS-2026-')$q$ INTO v; PERFORM set_config('s3.r1_denied_next_client_code', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r1_denied_next_client_code', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c3000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (name, created_by) VALUES ('R2 second', auth.uid())$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r2_create_client_still', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_create_client_still', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (client_id, name, created_by) VALUES ('d7000000-0000-4000-8000-000000000002', 'After revoke', auth.uid())$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s3.r2_revoked_create_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s3.r2_revoked_create_site', 'blocked', true); END $d$;
RESET ROLE;
DO $r$
DECLARE r record; got text; want text; fails text := ''; info text := ''; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('r1_sees_existing_clients', '0'),
    ('r1_sees_existing_sites', '0'),
    ('r1_next_client_code', 'C-IS-2026-0005'),
    ('r1_create_client', 'allowed'),
    ('r1_sees_own_client', '1'),
    ('r1_create_client_as_r2', 'blocked'),
    ('r1_create_client_no_creator', 'blocked'),
    ('r1_next_site_code', 'S-C-IS-2026-9001-001'),
    ('r1_create_site', 'allowed'),
    ('r1_holds_own_site', '1'),
    ('r1_assignment_rows', '1'),
    ('r1_create_site_returning', '*'),
    ('r1_site_on_existing_client', 'no rows'),
    ('r1_site_on_existing_client_direct', 'blocked'),
    ('r1_contact_on_own_client', 'allowed'),
    ('r1_edit_own_client', 'allowed'),
    ('r1_change_creator', 'blocked'),
    ('r1_edit_existing_client', 'no rows'),
    ('r2_create_client', 'allowed'),
    ('r2_create_site', 'allowed'),
    ('r2_sees_r1_client', '0'),
    ('r2_sees_r1_site', '0'),
    ('r2_site_on_r1_client', 'blocked'),
    ('r2_sees_existing_clients', '0'),
    ('r1_sees_r2_client', '0'),
    ('admin_sees_clients', 'PRE_CLIENTS+2'),
    ('admin_sees_sites', '*'),
    ('admin_create_site', 'allowed'),
    ('admin_site_assignment_rows', '0'),
    ('admin_remove_r1_from_site', 'allowed'),
    ('r1_after_removal_sees_site', '0'),
    ('r1_after_removal_sees_client', '1'),
    ('r1_sees_admin_site_on_own_client', '0'),
    ('r1_denied_create_client', 'blocked'),
    ('r1_denied_next_client_code', 'ERROR*'),
    ('r2_create_client_still', 'allowed'),
    ('r2_revoked_create_site', 'blocked')) t(k, w) LOOP
    got := current_setting('s3.' || r.k, true);
    want := replace(r.w, 'PRE_CLIENTS+2', ((current_setting('s3.pre_clients')::int) + 2)::text);
    n := n + 1;
    IF want = '*' THEN info := info || r.k || '=' || coalesce(got,'?') || '; ';
    ELSIF want = 'ERROR*' THEN IF got NOT LIKE 'ERROR%' THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ERROR; '; END IF;
    ELSIF got IS DISTINCT FROM want THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ' || want || '; ';
    END IF;
  END LOOP;
  RAISE EXCEPTION 'SCOPE3 RESULT (rolled back): % checks; FAILS: %; INFO: % pre_clients=% pre_sites=%',
    n, CASE WHEN fails = '' THEN 'none' ELSE fails END, info, current_setting('s3.pre_clients'), current_setting('s3.pre_sites');
END $r$;

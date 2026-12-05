-- SCOPE-4 — client grants, checked against the real database. Run INSIDE a transaction that is
-- ROLLED BACK: BEGIN; <0147 body without BEGIN/COMMIT, or nothing once applied>; <this file>;
-- (the last statement raises the results, which also rolls everything back)
-- Fixture: R1 and R2 are new Sales Reps holding nothing. Jay is the real Admin. The 4 existing
-- clients are the live ones (no creator). Generated; keep the two in step.
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c4000000-0000-4000-8000-000000000001', 'scope4-r1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R1","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c4000000-0000-4000-8000-000000000002', 'scope4-r2@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R2","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id IN ('c4000000-0000-4000-8000-000000000001','c4000000-0000-4000-8000-000000000002');
DELETE FROM public.site_assignments WHERE user_id IN ('c4000000-0000-4000-8000-000000000001','c4000000-0000-4000-8000-000000000002');
SELECT set_config('s4.pre_clients', (SELECT count(*)::text FROM public.clients), true), set_config('s4.pre_audit', (SELECT count(*)::text FROM public.activity_log WHERE changes ? 'client_access'), true);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c4000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE created_by IS NULL$q$ INTO v; PERFORM set_config('s4.r1_sees_existing_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_sees_existing_clients', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (id, name, created_by, client_code) VALUES ('d4000000-0000-4000-8000-000000000001', 'S4 R1 Client', 'c4000000-0000-4000-8000-000000000001', 'C-IS-2026-9401')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_create_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_create_client', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.r1_sees_own_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_sees_own_client', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.client_assignments WHERE client_id = 'd4000000-0000-4000-8000-000000000001' AND user_id = 'c4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.r1_client_grant_rows', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_client_grant_rows', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (name, created_by, client_code) VALUES ('S4 Returning', 'c4000000-0000-4000-8000-000000000001', 'C-IS-2026-9403') RETURNING id$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_create_client_returning', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_create_client_returning', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.clients (id, name, created_by, client_code) VALUES ('d4000000-0000-4000-8000-000000000002', 'S4 R1 Client B', 'c4000000-0000-4000-8000-000000000001', 'C-IS-2026-9402')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_create_client2', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_create_client2', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.sites (id, client_id, name, created_by) VALUES ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'S4 R1 Site', 'c4000000-0000-4000-8000-000000000001')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_create_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_create_site', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.contacts (client_id, first_name, last_name) VALUES ('d4000000-0000-4000-8000-000000000002', 'Pat', 'Own')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_contact_on_own_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_contact_on_own_client', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.client_assignments (client_id, user_id) SELECT id, 'c4000000-0000-4000-8000-000000000001' FROM public.clients WHERE created_by IS NULL LIMIT 1$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_self_grant_existing_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_self_grant_existing_client', 'blocked', true); END $d$;
RESET ROLE; SELECT set_config('s4.top_tech', (SELECT id::text FROM public.clients WHERE created_by IS NULL ORDER BY created_at LIMIT 1), true); SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.client_assignments (client_id, user_id) VALUES (current_setting('s4.top_tech')::uuid, 'c4000000-0000-4000-8000-000000000001')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_self_grant_existing_client_direct', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_self_grant_existing_client_direct', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.client_assignments (client_id, role) VALUES (current_setting('s4.top_tech')::uuid, 'SalesRep')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_role_grant_existing_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_role_grant_existing_client', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$DELETE FROM public.client_assignments WHERE client_id = 'd4000000-0000-4000-8000-000000000002'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_remove_own_grant', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_remove_own_grant', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = current_setting('s4.top_tech')::uuid$q$ INTO v; PERFORM set_config('s4.r1_sees_top_tech', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_sees_top_tech', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c4000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id IN ('d4000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000002')$q$ INTO v; PERFORM set_config('s4.r2_sees_r1_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r2_sees_r1_clients', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients$q$ INTO v; PERFORM set_config('s4.admin_sees_clients', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_sees_clients', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id IN ('d4000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000002') AND created_by = 'c4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.created_by_kept', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.created_by_kept', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$DELETE FROM public.client_assignments WHERE client_id = 'd4000000-0000-4000-8000-000000000002' AND user_id = 'c4000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_remove_c2_grant', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_remove_c2_grant', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$DELETE FROM public.client_assignments WHERE client_id = 'd4000000-0000-4000-8000-000000000001' AND user_id = 'c4000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_remove_c1_grant', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_remove_c1_grant', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c4000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd4000000-0000-4000-8000-000000000002'$q$ INTO v; PERFORM set_config('s4.r1_after_c2_removal', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_after_c2_removal', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.contacts WHERE client_id = 'd4000000-0000-4000-8000-000000000002'$q$ INTO v; PERFORM set_config('s4.r1_after_c2_removal_contacts', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_after_c2_removal_contacts', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.r1_after_c1_grant_removal', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_after_c1_grant_removal', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.clients SET name = 'x' WHERE id = 'd4000000-0000-4000-8000-000000000002'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.r1_edit_c2_after_removal', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_edit_c2_after_removal', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$DELETE FROM public.site_assignments WHERE site_id = 'd5000000-0000-4000-8000-000000000001' AND user_id = 'c4000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_remove_r1_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_remove_r1_site', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.sites SET name = 'S4 R1 Site (edited)' WHERE id = 'd5000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_edit_site', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_edit_site', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$UPDATE public.clients SET name = 'S4 R1 Client (edited)' WHERE id = 'd4000000-0000-4000-8000-000000000001'$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_edit_client', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_edit_client', 'blocked', true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.site_assignments WHERE site_id = 'd5000000-0000-4000-8000-000000000001' AND user_id = 'c4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.site_not_regranted', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.site_not_regranted', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.client_assignments WHERE user_id = 'c4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.client_not_regranted', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.client_not_regranted', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c4000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id IN ('d4000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000002')$q$ INTO v; PERFORM set_config('s4.r1_after_both_removed_client', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_after_both_removed_client', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.sites WHERE id = 'd5000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.r1_after_both_removed_site', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r1_after_both_removed_site', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE n int; BEGIN EXECUTE $q$INSERT INTO public.client_assignments (client_id, role, created_by) VALUES ('d4000000-0000-4000-8000-000000000002', 'SalesRep', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb')$q$; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s4.admin_role_grant_c2', CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s4.admin_role_grant_c2', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c4000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.clients WHERE id = 'd4000000-0000-4000-8000-000000000002'$q$ INTO v; PERFORM set_config('s4.r2_sees_c2_via_role', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r2_sees_c2_via_role', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.client_assignments WHERE client_id = 'd4000000-0000-4000-8000-000000000002'$q$ INTO v; PERFORM set_config('s4.r2_reads_role_grant', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.r2_reads_role_grant', 'ERROR: ' || SQLERRM, true); END $d$;
RESET ROLE;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.client_assignments ca JOIN public.clients c ON c.id = ca.client_id WHERE c.created_by IS NULL$q$ INTO v; PERFORM set_config('s4.blank_clients_with_grants', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.blank_clients_with_grants', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT (count(*) - current_setting('s4.pre_audit')::int)::text FROM public.activity_log WHERE changes ? 'client_access'$q$ INTO v; PERFORM set_config('s4.audit_rows_auto', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.audit_rows_auto', 'ERROR: ' || SQLERRM, true); END $d$;
DO $d$ DECLARE v text; BEGIN EXECUTE $q$SELECT count(*)::text FROM public.activity_log WHERE entity_id IN ('d4000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000002') AND changes ? 'client_access' AND actor_id = 'c4000000-0000-4000-8000-000000000001'$q$ INTO v; PERFORM set_config('s4.audit_actor', coalesce(v,'∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s4.audit_actor', 'ERROR: ' || SQLERRM, true); END $d$;
DO $r$
DECLARE r record; got text; want text; n int := 0; fails text := ''; info text := '';
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('r1_sees_existing_clients', '0'),
    ('r1_create_client', 'allowed'),
    ('r1_sees_own_client', '1'),
    ('r1_client_grant_rows', '1'),
    ('r1_create_client_returning', 'blocked'),
    ('r1_create_client2', 'allowed'),
    ('r1_create_site', 'allowed'),
    ('r1_contact_on_own_client', 'allowed'),
    ('r1_self_grant_existing_client', 'no rows'),
    ('r1_self_grant_existing_client_direct', 'blocked'),
    ('r1_role_grant_existing_client', 'blocked'),
    ('r1_remove_own_grant', 'no rows'),
    ('r1_sees_top_tech', '0'),
    ('r2_sees_r1_clients', '0'),
    ('admin_sees_clients', 'PRE+2'),
    ('created_by_kept', '2'),
    ('admin_remove_c2_grant', 'allowed'),
    ('admin_remove_c1_grant', 'allowed'),
    ('r1_after_c2_removal', '0'),
    ('r1_after_c2_removal_contacts', '0'),
    ('r1_after_c1_grant_removal', '1'),
    ('r1_edit_c2_after_removal', 'no rows'),
    ('admin_remove_r1_site', 'allowed'),
    ('admin_edit_site', 'allowed'),
    ('admin_edit_client', 'allowed'),
    ('site_not_regranted', '0'),
    ('client_not_regranted', '0'),
    ('r1_after_both_removed_client', '0'),
    ('r1_after_both_removed_site', '0'),
    ('admin_role_grant_c2', 'allowed'),
    ('r2_sees_c2_via_role', '1'),
    ('r2_reads_role_grant', '1'),
    ('blank_clients_with_grants', '0'),
    ('audit_rows_auto', '2'),
    ('audit_actor', '2')) t(k, w) LOOP
    got := current_setting('s4.' || r.k, true);
    want := replace(r.w, 'PRE+2', ((current_setting('s4.pre_clients')::int) + 2)::text);
    n := n + 1;
    IF got IS DISTINCT FROM want THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ' || want || '; '; END IF;
  END LOOP;
  RAISE EXCEPTION 'SCOPE4 RESULT (rolled back): % checks; FAILS: %; pre_clients=%',
    n, CASE WHEN fails = '' THEN 'none' ELSE fails END, current_setting('s4.pre_clients');
END $r$;

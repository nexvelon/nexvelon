-- SCOPE-5 — the company-wide level and the service-contract switch, checked against the real
-- database. Run INSIDE a transaction that is ROLLED BACK: BEGIN; <0149 body without BEGIN/COMMIT,
-- or nothing once applied>; <this file>; (the last statement raises the results and rolls back).
-- Fixture: ACC and ACC2 are Accountants holding NO sites; REP a Sales Rep holding site S1.
-- Records: quote S5Q-1 (REP's, on S1), quote S5Q-2 (Admin's, on S2), an invoice + payment on S2,
-- a project on S2, a PO with no site, and contract K1 sold by REP on S1. Generated.
-- NOTE sites_po = 1: a PO with no site and no project is not site data; SCOPE-2 (0143) already
-- shows it to anyone at "all on my sites". Unchanged here — recorded so the check states it.
CREATE FUNCTION public.s5_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('s5.' || k, coalesce(v, '∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s5.' || k, 'ERROR: ' || SQLERRM, true); END $f$;
CREATE FUNCTION public.s5_w(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE n int; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s5.' || k, CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s5.' || k, 'blocked', true); END $f$;
GRANT EXECUTE ON FUNCTION public.s5_q(text, text), public.s5_w(text, text) TO authenticated;
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('f5000000-0000-4000-8000-000000000001', 'scope5-acc@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"ACC","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Accountant' WHERE id = 'f5000000-0000-4000-8000-000000000001';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('f5000000-0000-4000-8000-000000000002', 'scope5-acc2@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"ACC2","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Accountant' WHERE id = 'f5000000-0000-4000-8000-000000000002';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('f5000000-0000-4000-8000-000000000003', 'scope5-rep@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"REP","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id = 'f5000000-0000-4000-8000-000000000003';
SELECT set_config('s5.s1', (SELECT id::text FROM public.sites ORDER BY created_at LIMIT 1), true);
SELECT set_config('s5.s2', (SELECT id::text FROM public.sites WHERE id <> current_setting('s5.s1')::uuid ORDER BY created_at LIMIT 1), true);
SELECT set_config('s5.c1', (SELECT client_id::text FROM public.sites WHERE id = current_setting('s5.s1')::uuid), true);
SELECT set_config('s5.c2', (SELECT client_id::text FROM public.sites WHERE id = current_setting('s5.s2')::uuid), true);
INSERT INTO public.site_assignments (site_id, user_id) VALUES (current_setting('s5.s1')::uuid, 'f5000000-0000-4000-8000-000000000003');
INSERT INTO public.quotes (id, number, name, client_id, site_id, status, owner_id, data) VALUES ('S5Q-1', 'S5-TEST-1', 'S5 rep quote', current_setting('s5.c1')::uuid, current_setting('s5.s1')::uuid, 'Draft', 'f5000000-0000-4000-8000-000000000003', '{}'::jsonb), ('S5Q-2', 'S5-TEST-2', 'S5 admin quote', current_setting('s5.c2')::uuid, current_setting('s5.s2')::uuid, 'Draft', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', '{}'::jsonb);
SELECT set_config('s5.total_quotes', (SELECT count(*)::text FROM public.quotes), true);
SELECT set_config('s5.total_clients', (SELECT count(*)::text FROM public.clients), true);
SELECT set_config('s5.total_sites', (SELECT count(*)::text FROM public.sites), true);
INSERT INTO public.invoices (id, opco, client_id, site_id, created_by) VALUES ('f6100000-0000-4000-8000-000000000001', 'guardian', current_setting('s5.c2')::uuid, current_setting('s5.s2')::uuid, 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb');
INSERT INTO public.invoice_payments (invoice_id, amount, method, paid_at) VALUES ('f6100000-0000-4000-8000-000000000001', 10, 'cheque', '2027-01-01');
INSERT INTO public.vendors (id, name) VALUES ('f6400000-0000-4000-8000-000000000001', 'S5 vendor');
INSERT INTO public.purchase_orders (id, po_number, vendor_id, created_by) VALUES ('f6200000-0000-4000-8000-000000000001', 'S5-PO-1', 'f6400000-0000-4000-8000-000000000001', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, created_by) VALUES ('f6300000-0000-4000-8000-000000000001', 'S5-P-1', 'guardian', current_setting('s5.c2')::uuid, current_setting('s5.s2')::uuid, 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb');
INSERT INTO public.service_contracts (id, opco, client_id, site_id, name, cadence, start_date, created_by, sold_by) VALUES ('f6000000-0000-4000-8000-000000000001', 'guardian', current_setting('s5.c1')::uuid, current_setting('s5.s1')::uuid, 'S5 K1', 'monthly', '2027-01-01', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'f5000000-0000-4000-8000-000000000003');
INSERT INTO public.service_contract_lines (contract_id, description, amount) VALUES ('f6000000-0000-4000-8000-000000000001', 'Monitoring', 50);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('own_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('own_quotes_all', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('own_clients', $q$SELECT count(*)::text FROM public.clients$q$);
SELECT public.s5_q('own_sites', $q$SELECT count(*)::text FROM public.sites$q$);
SELECT public.s5_q('own_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('own_payment', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('own_po', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f6200000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('own_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f6300000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('own_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('own_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000001', 'records', 'viewAll', 'granted', 'SCOPE-5 check');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('sites_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('sites_quotes_all', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('sites_clients', $q$SELECT count(*)::text FROM public.clients$q$);
SELECT public.s5_q('sites_sites', $q$SELECT count(*)::text FROM public.sites$q$);
SELECT public.s5_q('sites_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('sites_payment', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('sites_po', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f6200000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('sites_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f6300000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('sites_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('sites_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000001', 'records', 'viewCompany', 'granted', 'SCOPE-5 check');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('company_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('company_quotes_all', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('company_clients', $q$SELECT count(*)::text FROM public.clients$q$);
SELECT public.s5_q('company_sites', $q$SELECT count(*)::text FROM public.sites$q$);
SELECT public.s5_q('company_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_payment', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_po', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f6200000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f6300000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_w('company_edits_k1', $q$UPDATE public.service_contracts SET notes = 'x' WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('company_k1_activity_fn', $q$SELECT public.nx_can_see_entity('service_contract', 'f6000000-0000-4000-8000-000000000001')::text$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('acc2_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('acc2_quotes_all', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('acc2_clients', $q$SELECT count(*)::text FROM public.clients$q$);
SELECT public.s5_q('acc2_sites', $q$SELECT count(*)::text FROM public.sites$q$);
SELECT public.s5_q('acc2_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc2_payment', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc2_po', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f6200000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc2_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f6300000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc2_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc2_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('rep_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('rep_quotes_all', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('rep_clients', $q$SELECT count(*)::text FROM public.clients$q$);
SELECT public.s5_q('rep_sites', $q$SELECT count(*)::text FROM public.sites$q$);
SELECT public.s5_q('rep_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('rep_payment', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f6100000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('rep_po', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f6200000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('rep_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f6300000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('rep_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('rep_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('rep_fixture_quotes', $q$SELECT string_agg(id, ',' ORDER BY id) FROM public.quotes WHERE id IN ('S5Q-1','S5Q-2')$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000001', 'records', 'viewAllContracts', 'granted', 'SCOPE-5 check');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('switch_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('switch_k1_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('switch_k1_entity', $q$SELECT public.nx_can_see_entity('service_contract', 'f6000000-0000-4000-8000-000000000001')::text$q$);
SELECT public.s5_w('switch_acc_with_financials_edit_edits_k1', $q$UPDATE public.service_contracts SET notes = 'acc' WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
UPDATE public.user_permission_overrides SET revoked_at = now() WHERE user_id = 'f5000000-0000-4000-8000-000000000001' AND resource = 'records' AND action = 'viewCompany' AND revoked_at IS NULL;
UPDATE public.user_permission_overrides SET revoked_at = now() WHERE user_id = 'f5000000-0000-4000-8000-000000000001' AND resource = 'records' AND action = 'viewAll' AND revoked_at IS NULL;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('revoked_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('revoked_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('switch_alone_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
UPDATE public.user_permission_overrides SET revoked_at = now() WHERE user_id = 'f5000000-0000-4000-8000-000000000001' AND resource = 'records' AND action = 'viewAllContracts' AND revoked_at IS NULL;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('switch_revoked_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.role_permission_matrix (role, resource, action, granted) VALUES ('Accountant', 'records', 'viewCompany', true);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('role_company_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('role_company_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.s5_q('role_company_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000002', 'records', 'viewCompany', 'denied', 'SCOPE-5 check');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('deny_beats_role_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('deny_beats_role_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
DELETE FROM public.role_permission_matrix WHERE role = 'Accountant' AND resource = 'records' AND action = 'viewCompany';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('role_removed_acc_level', $q$SELECT public.nx_record_level()$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_w('acc_grants_self_company', $q$INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000001', 'records', 'viewCompany', 'granted', 'me')$q$);
SELECT public.s5_w('acc_grants_role_company', $q$INSERT INTO public.role_permission_matrix (role, resource, action, granted) VALUES ('Accountant', 'records', 'viewCompany', true)$q$);
SELECT public.s5_w('acc_grants_self_contracts', $q$INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f5000000-0000-4000-8000-000000000001', 'records', 'viewAllContracts', 'granted', 'me')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'f5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('acc_still_own', $q$SELECT public.nx_record_level()$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('admin_level', $q$SELECT public.nx_record_level()$q$);
SELECT public.s5_q('admin_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
SELECT public.s5_q('no_role_holds_new_cells', $q$SELECT count(*)::text FROM public.role_permission_matrix WHERE resource = 'records' AND action IN ('viewCompany','viewAllContracts')$q$);
SELECT public.s5_q('records_cells_unchanged', $q$SELECT string_agg(role || ':' || action, ',' ORDER BY role, action) FROM public.role_permission_matrix WHERE resource = 'records' AND action = 'viewAll'$q$);
DO $r$ DECLARE r record; got text; want text; n int := 0; fails text := ''; BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('own_level', 'own'),
    ('own_quotes_all', '0'),
    ('own_clients', '0'),
    ('own_sites', '0'),
    ('own_invoice', '0'),
    ('own_payment', '0'),
    ('own_po', '0'),
    ('own_project', '0'),
    ('own_contract', '0'),
    ('own_contract_lines', '0'),
    ('sites_level', 'sites'),
    ('sites_quotes_all', '0'),
    ('sites_clients', '0'),
    ('sites_sites', '0'),
    ('sites_invoice', '0'),
    ('sites_payment', '0'),
    ('sites_po', '1'),
    ('sites_project', '0'),
    ('sites_contract', '0'),
    ('sites_contract_lines', '0'),
    ('company_level', 'company'),
    ('company_quotes_all', 'TOTAL_QUOTES'),
    ('company_clients', 'TOTAL_CLIENTS'),
    ('company_sites', 'TOTAL_SITES'),
    ('company_invoice', '1'),
    ('company_payment', '1'),
    ('company_po', '1'),
    ('company_project', '1'),
    ('company_contract', '0'),
    ('company_contract_lines', '0'),
    ('company_edits_k1', 'no rows'),
    ('company_k1_activity_fn', 'false'),
    ('acc2_level', 'own'),
    ('acc2_quotes_all', '0'),
    ('acc2_clients', '0'),
    ('acc2_sites', '0'),
    ('acc2_invoice', '0'),
    ('acc2_payment', '0'),
    ('acc2_po', '0'),
    ('acc2_project', '0'),
    ('acc2_contract', '0'),
    ('acc2_contract_lines', '0'),
    ('rep_level', 'own'),
    ('rep_invoice', '0'),
    ('rep_payment', '0'),
    ('rep_po', '0'),
    ('rep_project', '0'),
    ('rep_contract', '1'),
    ('rep_contract_lines', '1'),
    ('rep_fixture_quotes', 'S5Q-1'),
    ('switch_k1', '1'),
    ('switch_k1_lines', '1'),
    ('switch_k1_entity', 'true'),
    ('switch_acc_with_financials_edit_edits_k1', 'allowed'),
    ('revoked_level', 'own'),
    ('revoked_quotes', '0'),
    ('switch_alone_k1', '1'),
    ('switch_revoked_k1', '0'),
    ('role_company_level', 'company'),
    ('role_company_quotes', 'TOTAL_QUOTES'),
    ('role_company_k1', '0'),
    ('deny_beats_role_level', 'own'),
    ('deny_beats_role_quotes', '0'),
    ('role_removed_acc_level', 'own'),
    ('acc_grants_self_company', 'blocked'),
    ('acc_grants_role_company', 'blocked'),
    ('acc_grants_self_contracts', 'blocked'),
    ('acc_still_own', 'own'),
    ('admin_level', 'all'),
    ('admin_k1', '1'),
    ('no_role_holds_new_cells', '0'),
    ('records_cells_unchanged', 'Admin:viewAll')) t(k, w) LOOP
    got := current_setting('s5.' || r.k, true);
    want := replace(replace(replace(r.w, 'TOTAL_QUOTES', current_setting('s5.total_quotes')), 'TOTAL_CLIENTS', current_setting('s5.total_clients')), 'TOTAL_SITES', current_setting('s5.total_sites'));
    n := n + 1;
    IF got IS DISTINCT FROM want THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ' || want || '; '; END IF;
  END LOOP;
  RAISE EXCEPTION 'SCOPE5 RESULT (rolled back): % checks; FAILS: %', n, CASE WHEN fails = '' THEN 'none' ELSE fails END;
END $r$;

-- SOLD-BY-1 — service contract ownership and commissioning sign-off, checked against the real
-- database. Run INSIDE a transaction that is ROLLED BACK: BEGIN; <0148 body without BEGIN/COMMIT,
-- or nothing once applied>; <this file>; (the last statement raises the results and rolls back).
-- Fixture: R1, R2 Sales Reps; ACC an Accountant (financials:edit, enters contracts); TECH a
-- Technician — all four hold the SAME site. OUT is a Technician holding nothing. Generated.
CREATE FUNCTION public.s5_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('s5.' || k, coalesce(v, '∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('s5.' || k, 'ERROR: ' || SQLERRM, true); END $f$;
CREATE FUNCTION public.s5_w(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE n int; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('s5.' || k, CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('s5.' || k, 'blocked', true); END $f$;
GRANT EXECUTE ON FUNCTION public.s5_q(text, text), public.s5_w(text, text) TO authenticated;
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c5000000-0000-4000-8000-000000000001', 'soldby-r1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R1","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id = 'c5000000-0000-4000-8000-000000000001';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c5000000-0000-4000-8000-000000000002', 'soldby-r2@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R2","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id = 'c5000000-0000-4000-8000-000000000002';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c5000000-0000-4000-8000-000000000003', 'soldby-acc@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"ACC","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Accountant' WHERE id = 'c5000000-0000-4000-8000-000000000003';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c5000000-0000-4000-8000-000000000004', 'soldby-tech@example.invalid', 'authenticated', 'authenticated', '{"role":"Technician","first_name":"TECH","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Technician' WHERE id = 'c5000000-0000-4000-8000-000000000004';
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c5000000-0000-4000-8000-000000000005', 'soldby-out@example.invalid', 'authenticated', 'authenticated', '{"role":"Technician","first_name":"OUT","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Technician' WHERE id = 'c5000000-0000-4000-8000-000000000005';
SELECT set_config('s5.site', (SELECT id::text FROM public.sites ORDER BY created_at LIMIT 1), true);
SELECT set_config('s5.client', (SELECT client_id::text FROM public.sites WHERE id = current_setting('s5.site')::uuid), true);
INSERT INTO public.site_assignments (site_id, user_id) SELECT current_setting('s5.site')::uuid, u FROM unnest(ARRAY['c5000000-0000-4000-8000-000000000001','c5000000-0000-4000-8000-000000000002','c5000000-0000-4000-8000-000000000003','c5000000-0000-4000-8000-000000000004']::uuid[]) u ON CONFLICT DO NOTHING;
SELECT set_config('s5.pre_contracts', (SELECT count(*)::text FROM public.service_contracts), true);
INSERT INTO public.projects (id, project_number, opco, client_id, site_id) VALUES ('d6100000-0000-4000-8000-000000000001', 'S5-TEST-1', 'guardian', current_setting('s5.client')::uuid, current_setting('s5.site')::uuid);
INSERT INTO public.project_jobs (id, project_id, job_type, title) SELECT 'd6200000-0000-4000-8000-000000000001', 'd6100000-0000-4000-8000-000000000001', 'main_job', 'S5 job' WHERE NOT EXISTS (SELECT 1 FROM public.project_jobs WHERE project_id = 'd6100000-0000-4000-8000-000000000001');
INSERT INTO public.commissioning_runs (id, project_id, job_id, title) SELECT 'd6300000-0000-4000-8000-000000000001', 'd6100000-0000-4000-8000-000000000001', (SELECT id FROM public.project_jobs WHERE project_id = 'd6100000-0000-4000-8000-000000000001' ORDER BY created_at LIMIT 1), 'S5 run';
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.commissioning_items (id, run_id, description, result) VALUES ('d6400000-0000-4000-8000-000000000009', 'd6300000-0000-4000-8000-000000000001', 'Old check', 'pass');
UPDATE public.commissioning_items SET completed_by = NULL, completed_at = NULL WHERE id = 'd6400000-0000-4000-8000-000000000009';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('acc_creates_k1_sold_by_r1', $q$SELECT public.nx_create_service_contract(jsonb_build_object('id', 'd6000000-0000-4000-8000-000000000001', 'opco', 'guardian', 'client_id', current_setting('s5.client'), 'site_id', current_setting('s5.site'), 'name', 'S5 1', 'cadence', 'monthly', 'start_date', '2027-01-01', 'sold_by', 'c5000000-0000-4000-8000-000000000001'), '[{"description": "Monitoring", "amount": 50}]'::jsonb)::text$q$);
SELECT public.s5_q('acc_creates_k2_sold_by_r2', $q$SELECT public.nx_create_service_contract(jsonb_build_object('id', 'd6000000-0000-4000-8000-000000000002', 'opco', 'guardian', 'client_id', current_setting('s5.client'), 'site_id', current_setting('s5.site'), 'name', 'S5 2', 'cadence', 'monthly', 'start_date', '2027-01-01', 'sold_by', 'c5000000-0000-4000-8000-000000000002'), '[{"description": "Monitoring", "amount": 50}]'::jsonb)::text$q$);
SELECT public.s5_q('acc_creates_k3_own_sale', $q$SELECT public.nx_create_service_contract(jsonb_build_object('id', 'd6000000-0000-4000-8000-000000000003', 'opco', 'guardian', 'client_id', current_setting('s5.client'), 'site_id', current_setting('s5.site'), 'name', 'S5 3', 'cadence', 'monthly', 'start_date', '2027-01-01', 'sold_by', 'c5000000-0000-4000-8000-000000000003'), '[{"description": "Monitoring", "amount": 50}]'::jsonb)::text$q$);
SELECT public.s5_q('acc_sees', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
SELECT public.s5_q('acc_sees_k1_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc_created_by_kept', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'd6000000-0000-4000-8000-000000000003' AND created_by = 'c5000000-0000-4000-8000-000000000003'$q$);
SELECT public.s5_w('acc_direct_insert_for_r1', $q$INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date, created_by, sold_by) VALUES ('guardian', current_setting('s5.client')::uuid, current_setting('s5.site')::uuid, 'Sneak', 'monthly', '2027-01-01', 'c5000000-0000-4000-8000-000000000003', 'c5000000-0000-4000-8000-000000000001')$q$);
SELECT public.s5_w('acc_edits_own_sale', $q$UPDATE public.service_contracts SET notes = 'acc note' WHERE id = 'd6000000-0000-4000-8000-000000000003'$q$);
SELECT public.s5_w('acc_changes_seller_own_sale', $q$UPDATE public.service_contracts SET sold_by = 'c5000000-0000-4000-8000-000000000001' WHERE id = 'd6000000-0000-4000-8000-000000000003'$q$);
SELECT public.s5_w('acc_edits_k1_not_visible', $q$UPDATE public.service_contracts SET notes = 'x' WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('acc_no_seller', $q$SELECT public.nx_create_service_contract(jsonb_build_object('id', 'd6000000-0000-4000-8000-00000000000a', 'opco', 'guardian', 'client_id', current_setting('s5.client'), 'site_id', current_setting('s5.site'), 'name', 'S5 a', 'cadence', 'monthly', 'start_date', '2027-01-01', 'sold_by', ''), '[{"description": "Monitoring", "amount": 50}]'::jsonb)::text$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r1_sees', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
SELECT public.s5_q('r1_sees_k1_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_w('r1_changes_seller', $q$UPDATE public.service_contracts SET sold_by = 'c5000000-0000-4000-8000-000000000002' WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_w('r1_reprices_own_contract', $q$UPDATE public.service_contracts SET notes = 'r1 note' WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_w('r1_self_share_k2', $q$INSERT INTO public.service_contract_assignments (contract_id, user_id) VALUES ('d6000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001')$q$);
SELECT public.s5_q('r1_rpc_without_permission', $q$SELECT public.nx_create_service_contract(jsonb_build_object('id', 'd6000000-0000-4000-8000-00000000000b', 'opco', 'guardian', 'client_id', current_setting('s5.client'), 'site_id', current_setting('s5.site'), 'name', 'S5 b', 'cadence', 'monthly', 'start_date', '2027-01-01', 'sold_by', 'c5000000-0000-4000-8000-000000000001'), '[{"description": "Monitoring", "amount": 50}]'::jsonb)::text$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r2_sees', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000004', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000004', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('tech_same_site_sees', $q$SELECT count(*)::text FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('c5000000-0000-4000-8000-000000000002', 'records', 'viewAll', 'granted', 'SOLD-BY-1 check');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r2_viewall_sees_k1', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('r2_viewall_k1_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'd6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('admin_sees_all', $q$SELECT count(*)::text FROM public.service_contracts$q$);
SELECT public.s5_w('admin_share_k1_r2', $q$INSERT INTO public.service_contract_assignments (contract_id, user_id, created_by) VALUES ('d6000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000002', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb')$q$);
SELECT public.s5_w('admin_share_k2_accountants', $q$INSERT INTO public.service_contract_assignments (contract_id, role, created_by) VALUES ('d6000000-0000-4000-8000-000000000002', 'Accountant', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r2_after_share', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r1_after_r2_share', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('acc_after_role_share', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000004', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000004', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('tech_after_shares', $q$SELECT count(*)::text FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_w('admin_revoke_k1_r2', $q$DELETE FROM public.service_contract_assignments WHERE contract_id = 'd6000000-0000-4000-8000-000000000001' AND user_id = 'c5000000-0000-4000-8000-000000000002'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r2_after_revoke', $q$SELECT string_agg(right(id::text,1), ',' ORDER BY id) FROM public.service_contracts WHERE id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003')$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_w('admin_moves_k1_to_r2', $q$UPDATE public.service_contracts SET sold_by = 'c5000000-0000-4000-8000-000000000002' WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r1_after_move', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r2_after_move', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'd6000000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
SELECT public.s5_q('audit_sold_by_rows', $q$SELECT count(*)::text FROM public.activity_log WHERE entity_id IN ('d6000000-0000-4000-8000-000000000001','d6000000-0000-4000-8000-000000000002','d6000000-0000-4000-8000-000000000003') AND changes ? 'sold_by'$q$);
SELECT public.s5_q('audit_move_row', $q$SELECT count(*)::text FROM public.activity_log WHERE entity_id = 'd6000000-0000-4000-8000-000000000001' AND changes->'sold_by'->>'from' = 'c5000000-0000-4000-8000-000000000001' AND changes->'sold_by'->>'to' = 'c5000000-0000-4000-8000-000000000002' AND actor_id = 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000004', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000004', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_w('tech_adds_items', $q$INSERT INTO public.commissioning_items (id, run_id, description, result, sort_order) VALUES ('d6400000-0000-4000-8000-000000000001', 'd6300000-0000-4000-8000-000000000001', 'Smoke detector 1', 'pending', 1), ('d6400000-0000-4000-8000-000000000002', 'd6300000-0000-4000-8000-000000000001', 'Pull station 1', 'pending', 2), ('d6400000-0000-4000-8000-000000000003', 'd6300000-0000-4000-8000-000000000001', 'Horn strobe 1', 'pending', 3)$q$);
SELECT public.s5_q('pending_has_no_signer', $q$SELECT count(*)::text FROM public.commissioning_items WHERE id IN ('d6400000-0000-4000-8000-000000000001','d6400000-0000-4000-8000-000000000002','d6400000-0000-4000-8000-000000000003') AND (completed_by IS NOT NULL OR completed_at IS NOT NULL)$q$);
SELECT public.s5_w('tech_passes_i1', $q$UPDATE public.commissioning_items SET result = 'pass' WHERE id = 'd6400000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_q('i1_signed_by_tech', $q$SELECT count(*)::text FROM public.commissioning_items WHERE id = 'd6400000-0000-4000-8000-000000000001' AND completed_by = 'c5000000-0000-4000-8000-000000000004' AND completed_at IS NOT NULL$q$);
SELECT public.s5_w('tech_forges_signer', $q$UPDATE public.commissioning_items SET result = 'fail', completed_by = 'c5000000-0000-4000-8000-000000000001', completed_at = '2020-01-01' WHERE id = 'd6400000-0000-4000-8000-000000000002'$q$);
SELECT public.s5_q('i2_signer_is_tech_not_forged', $q$SELECT count(*)::text FROM public.commissioning_items WHERE id = 'd6400000-0000-4000-8000-000000000002' AND completed_by = 'c5000000-0000-4000-8000-000000000004' AND completed_at > '2026-01-01'$q$);
SELECT public.s5_w('tech_edits_signer', $q$UPDATE public.commissioning_items SET completed_by = 'c5000000-0000-4000-8000-000000000001' WHERE id = 'd6400000-0000-4000-8000-000000000001'$q$);
SELECT public.s5_w('tech_resets_i2', $q$UPDATE public.commissioning_items SET result = 'pending' WHERE id = 'd6400000-0000-4000-8000-000000000002'$q$);
SELECT public.s5_q('i2_cleared', $q$SELECT count(*)::text FROM public.commissioning_items WHERE id = 'd6400000-0000-4000-8000-000000000002' AND completed_by IS NULL AND completed_at IS NULL$q$);
SELECT public.s5_w('tech_notes_old_item', $q$UPDATE public.commissioning_items SET actual_note = 'checked note' WHERE id = 'd6400000-0000-4000-8000-000000000009'$q$);
SELECT public.s5_q('old_item_not_recorded', $q$SELECT count(*)::text FROM public.commissioning_items WHERE id = 'd6400000-0000-4000-8000-000000000009' AND result = 'pass' AND completed_by IS NULL AND completed_at IS NULL$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('r1_sees_whole_list', $q$SELECT count(*)::text FROM public.commissioning_items WHERE run_id = 'd6300000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c5000000-0000-4000-8000-000000000005', true), set_config('request.jwt.claims', json_build_object('sub', 'c5000000-0000-4000-8000-000000000005', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_q('out_sees_none', $q$SELECT count(*)::text FROM public.commissioning_items WHERE run_id = 'd6300000-0000-4000-8000-000000000001'$q$);
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', true), set_config('request.jwt.claims', json_build_object('sub', 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.s5_w('admin_corrects_signer', $q$UPDATE public.commissioning_items SET completed_by = 'c5000000-0000-4000-8000-000000000001' WHERE id = 'd6400000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
SELECT public.s5_q('audit_signoff_rows', $q$SELECT count(*)::text FROM public.activity_log WHERE entity_id IN ('d6400000-0000-4000-8000-000000000001','d6400000-0000-4000-8000-000000000002') AND changes ? 'signed_off'$q$);
SELECT public.s5_q('audit_admin_correction', $q$SELECT count(*)::text FROM public.activity_log WHERE entity_id = 'd6400000-0000-4000-8000-000000000001' AND changes ? 'signed_off' AND actor_id = 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb'$q$);
DO $r$
DECLARE r record; got text; want text; n int := 0; fails text := '';
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('acc_creates_k1_sold_by_r1', 'd6000000-0000-4000-8000-000000000001'),
    ('acc_creates_k2_sold_by_r2', 'd6000000-0000-4000-8000-000000000002'),
    ('acc_creates_k3_own_sale', 'd6000000-0000-4000-8000-000000000003'),
    ('acc_sees', '3'),
    ('acc_sees_k1_lines', '0'),
    ('acc_created_by_kept', '1'),
    ('acc_direct_insert_for_r1', 'blocked'),
    ('acc_edits_own_sale', 'allowed'),
    ('acc_changes_seller_own_sale', 'blocked'),
    ('acc_edits_k1_not_visible', 'no rows'),
    ('acc_no_seller', 'ERROR*'),
    ('r1_sees', '1'),
    ('r1_sees_k1_lines', '1'),
    ('r1_changes_seller', 'no rows'),
    ('r1_reprices_own_contract', 'no rows'),
    ('r1_self_share_k2', 'blocked'),
    ('r1_rpc_without_permission', 'ERROR*'),
    ('r2_sees', '2'),
    ('tech_same_site_sees', '0'),
    ('r2_viewall_sees_k1', '0'),
    ('r2_viewall_k1_lines', '0'),
    ('admin_sees_all', 'PRE+3'),
    ('admin_share_k1_r2', 'allowed'),
    ('admin_share_k2_accountants', 'allowed'),
    ('r2_after_share', '1,2'),
    ('r1_after_r2_share', '1'),
    ('acc_after_role_share', '2,3'),
    ('tech_after_shares', '0'),
    ('admin_revoke_k1_r2', 'allowed'),
    ('r2_after_revoke', '2'),
    ('admin_moves_k1_to_r2', 'allowed'),
    ('r1_after_move', '0'),
    ('r2_after_move', '1'),
    ('audit_sold_by_rows', '4'),
    ('audit_move_row', '1'),
    ('tech_adds_items', 'allowed'),
    ('pending_has_no_signer', '0'),
    ('tech_passes_i1', 'allowed'),
    ('i1_signed_by_tech', '1'),
    ('tech_forges_signer', 'allowed'),
    ('i2_signer_is_tech_not_forged', '1'),
    ('tech_edits_signer', 'blocked'),
    ('tech_resets_i2', 'allowed'),
    ('i2_cleared', '1'),
    ('tech_notes_old_item', 'allowed'),
    ('old_item_not_recorded', '1'),
    ('r1_sees_whole_list', '4'),
    ('out_sees_none', '0'),
    ('admin_corrects_signer', 'allowed'),
    ('audit_signoff_rows', '4'),
    ('audit_admin_correction', '1')) t(k, w) LOOP
    got := current_setting('s5.' || r.k, true);
    want := replace(r.w, 'PRE+3', ((current_setting('s5.pre_contracts')::int) + 3)::text);
    n := n + 1;
    IF want = 'ERROR*' THEN IF got NOT LIKE 'ERROR%' THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ERROR; '; END IF;
    ELSIF got IS DISTINCT FROM want THEN fails := fails || r.k || ' got ' || coalesce(got,'?') || ' want ' || want || '; ';
    END IF;
  END LOOP;
  RAISE EXCEPTION 'SOLDBY1 RESULT (rolled back): % checks; FAILS: %', n, CASE WHEN fails = '' THEN 'none' ELSE fails END;
END $r$;

-- SCOPE-2 — ownership verification against the real database. Run INSIDE a transaction that is
-- ROLLED BACK: BEGIN; <0143 body without BEGIN/COMMIT, or nothing once applied>; <this file>; ROLLBACK;
-- Fixture: R1 and R2 (Sales Reps) BOTH hold site S1; each owns one of every record type there.
-- N1 (Sales Rep) holds S1 and owns nothing. Q-S2 is owned by R1 but on S2, which no rep holds.
-- Every surface is read as each user at OWN ONLY, then ALL ON MY SITES (role), a per-user grant,
-- and a per-user deny. Ends with one SELECT: FAIL rows (if any) and a SUMMARY.
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c2000000-0000-4000-8000-000000000001', 'scope2-r1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R1","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c2000000-0000-4000-8000-000000000002', 'scope2-r2@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R2","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('c2000000-0000-4000-8000-000000000003', 'scope2-n1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"N1","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'SalesRep' WHERE id IN ('c2000000-0000-4000-8000-000000000001','c2000000-0000-4000-8000-000000000002','c2000000-0000-4000-8000-000000000003');
INSERT INTO public.clients (id, name) VALUES ('d1000000-0000-4000-8000-000000000001', 'Scope2 Co');
INSERT INTO public.sites (id, client_id, name) VALUES ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'S2-ONE'), ('d2000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'S2-TWO');
INSERT INTO public.site_assignments (site_id, user_id) VALUES ('d2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001'), ('d2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002'), ('d2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000003');
INSERT INTO public.vendors (id, name) VALUES ('d3000000-0000-4000-8000-000000000001', 'Scope2 Vendor');
INSERT INTO public.quotes (id, data, client_id, site_id, owner_id, total) VALUES ('q-s2-r1', '{"name":"Q-R1"}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 100);
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title, pm_user_id) VALUES ('d4000000-0000-4000-8000-000000000001', 'P-S2-R1', 'integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'P-R1', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'main_job', 'J-R1');
INSERT INTO public.job_tasks (project_id, title) VALUES ('d4000000-0000-4000-8000-000000000001', 'T-R1');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('d4000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'D-R1');
INSERT INTO public.invoices (opco, client_id, site_id, notes, created_by) VALUES ('integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'INV-R1', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date, created_by) VALUES ('integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'SC-R1', 'monthly', current_date, 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.purchase_orders (po_number, vendor_id, project_id, created_by) VALUES ('PO-S2-R1', 'd3000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.rmas (rma_number, vendor_id, vendor_name, reason, created_by) VALUES ('RMA-S2-R1', 'd3000000-0000-4000-8000-000000000001', 'Scope2 Vendor', 'test', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.devices (site_id, label, created_by) VALUES ('d2000000-0000-4000-8000-000000000001', 'DEV-R1', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id, created_by) VALUES ('SJ-S2-R1', 'SJ-R1', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.commissioning_runs (id, project_id, job_id, created_by) VALUES ('d6000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.commissioning_items (run_id, description) VALUES ('d6000000-0000-4000-8000-000000000001', 'CI-R1');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-s2-r1', 'scope2/r1.pdf', 'ATT-R1');
INSERT INTO public.activity_log (entity_type, entity_id, action, entity_label) VALUES ('project', 'd4000000-0000-4000-8000-000000000001', 'update', 'ACT-R1');
INSERT INTO public.quotes (id, data, client_id, site_id, owner_id, total) VALUES ('q-s2-r2', '{"name":"Q-R2"}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002', 1000);
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title, pm_user_id) VALUES ('d4000000-0000-4000-8000-000000000002', 'P-S2-R2', 'integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'P-R2', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('d5000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000002', 'main_job', 'J-R2');
INSERT INTO public.job_tasks (project_id, title) VALUES ('d4000000-0000-4000-8000-000000000002', 'T-R2');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('d4000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000002', 'D-R2');
INSERT INTO public.invoices (opco, client_id, site_id, notes, created_by) VALUES ('integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'INV-R2', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date, created_by) VALUES ('integrated_solutions', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'SC-R2', 'monthly', current_date, 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.purchase_orders (po_number, vendor_id, project_id, created_by) VALUES ('PO-S2-R2', 'd3000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.rmas (rma_number, vendor_id, vendor_name, reason, created_by) VALUES ('RMA-S2-R2', 'd3000000-0000-4000-8000-000000000001', 'Scope2 Vendor', 'test', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.devices (site_id, label, created_by) VALUES ('d2000000-0000-4000-8000-000000000001', 'DEV-R2', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id, created_by) VALUES ('SJ-S2-R2', 'SJ-R2', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.commissioning_runs (id, project_id, job_id, created_by) VALUES ('d6000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.commissioning_items (run_id, description) VALUES ('d6000000-0000-4000-8000-000000000002', 'CI-R2');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-s2-r2', 'scope2/r2.pdf', 'ATT-R2');
INSERT INTO public.activity_log (entity_type, entity_id, action, entity_label) VALUES ('project', 'd4000000-0000-4000-8000-000000000002', 'update', 'ACT-R2');
INSERT INTO public.quotes (id, data, client_id, site_id, owner_id, total) VALUES ('q-s2-r1b', '{"name":"Q-R1B"}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 50);
INSERT INTO public.quotes (id, data, client_id, site_id, owner_id, total) VALUES ('q-s2-other', '{"name":"Q-S2"}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001', 7);
CREATE TABLE public.nx_scope2_surface (name text PRIMARY KEY, q text NOT NULL);
ALTER TABLE public.nx_scope2_surface ENABLE ROW LEVEL SECURITY;
CREATE POLICY nx_scope2_surface_read ON public.nx_scope2_surface FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.nx_scope2_surface TO authenticated;
INSERT INTO public.nx_scope2_surface (name, q) VALUES
  ('quotes', 'SELECT string_agg(data->>''name'', '','' ORDER BY data->>''name'') FROM public.quotes WHERE id LIKE ''q-s2-%'''),
  ('quote_total', 'SELECT sum(total)::int::text FROM public.quotes WHERE id LIKE ''q-s2-%'''),
  ('contracts', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.service_contracts WHERE name LIKE ''SC-R%'''),
  ('projects', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.projects WHERE project_number LIKE ''P-S2-%'''),
  ('jobs', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.project_jobs WHERE title IN (''J-R1'',''J-R2'')'),
  ('tasks', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.job_tasks WHERE title IN (''T-R1'',''T-R2'')'),
  ('deficiencies', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.job_deficiencies WHERE title IN (''D-R1'',''D-R2'')'),
  ('invoices', 'SELECT string_agg(notes, '','' ORDER BY notes) FROM public.invoices WHERE notes IN (''INV-R1'',''INV-R2'')'),
  ('purchase_orders', 'SELECT string_agg(po_number, '','' ORDER BY po_number) FROM public.purchase_orders WHERE po_number LIKE ''PO-S2-%'''),
  ('rmas', 'SELECT string_agg(rma_number, '','' ORDER BY rma_number) FROM public.rmas WHERE rma_number LIKE ''RMA-S2-%'''),
  ('devices', 'SELECT string_agg(label, '','' ORDER BY label) FROM public.devices WHERE label IN (''DEV-R1'',''DEV-R2'')'),
  ('schedule', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.schedule_jobs WHERE reference LIKE ''SJ-S2-%'''),
  ('commissioning_runs', 'SELECT count(*)::text FROM public.commissioning_runs WHERE id::text LIKE ''d6000000-%'''),
  ('commissioning_items', 'SELECT string_agg(description, '','' ORDER BY description) FROM public.commissioning_items WHERE description IN (''CI-R1'',''CI-R2'')'),
  ('attachments', 'SELECT string_agg(filename, '','' ORDER BY filename) FROM public.attachments WHERE filename IN (''ATT-R1'',''ATT-R2'')'),
  ('activity', 'SELECT string_agg(entity_label, '','' ORDER BY entity_label) FROM public.activity_log WHERE entity_label IN (''ACT-R1'',''ACT-R2'')');
-- ── OWN ONLY (the default) ──
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true), set_config('scope.who', 'r1', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
DO $d$ BEGIN INSERT INTO public.quotes (id, data, client_id, site_id, owner_id) VALUES ('q-s2-forged', '{}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002'); PERFORM set_config('scope.r1__w_quote_as_r2', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__w_quote_as_r2', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.quotes (id, data, client_id, site_id, owner_id) VALUES ('q-s2-mine', '{}', 'd1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001'); PERFORM set_config('scope.r1__w_quote_own', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__w_quote_own', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN UPDATE public.quotes SET data = data WHERE id = 'q-s2-r2'; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('scope.r1__w_update_r2_quote_rows', n::text, true); END $d$;
DO $d$ BEGIN INSERT INTO public.user_permission_overrides (user_id, resource, action, state) VALUES ('c2000000-0000-4000-8000-000000000001', 'records', 'viewAll', 'granted'); PERFORM set_config('scope.r1__w_self_override', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__w_self_override', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.user_grants (user_id, grant_key) VALUES ('c2000000-0000-4000-8000-000000000001', 'x'); PERFORM set_config('scope.r1__w_self_grant', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__w_self_grant', 'blocked', true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true), set_config('scope.who', 'r2', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true), set_config('scope.who', 'n1', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
-- ── ALL ON MY SITES for the Sales Rep role (what Jay ticks in Role Baselines) ──
INSERT INTO public.role_permission_matrix (role, resource, action) VALUES ('SalesRep', 'records', 'viewAll');
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true), set_config('scope.who', 'r1s', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true), set_config('scope.who', 'r2s', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true), set_config('scope.who', 'n1s', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
-- ── Per-user: role back to own only; R1 alone granted ──
DELETE FROM public.role_permission_matrix WHERE role = 'SalesRep' AND resource = 'records';
INSERT INTO public.user_permission_overrides (user_id, resource, action, state) VALUES ('c2000000-0000-4000-8000-000000000001', 'records', 'viewAll', 'granted');
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true), set_config('scope.who', 'r1o', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true), set_config('scope.who', 'r2o', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
-- ── Deny wins: role widened, R2 denied ──
INSERT INTO public.role_permission_matrix (role, resource, action) VALUES ('SalesRep', 'records', 'viewAll');
INSERT INTO public.user_permission_overrides (user_id, resource, action, state) VALUES ('c2000000-0000-4000-8000-000000000002', 'records', 'viewAll', 'denied');
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'c2000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true), set_config('scope.who', 'r2d', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
DELETE FROM public.role_permission_matrix WHERE role = 'SalesRep' AND resource = 'records';
-- ── Admin ──
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.profiles WHERE role = 'Admin' AND status = 'Active' AND email NOT LIKE 'scope2-%' LIMIT 1), true), set_config('request.jwt.claims', json_build_object('sub', (SELECT id::text FROM public.profiles WHERE role = 'Admin' AND status = 'Active' AND email NOT LIKE 'scope2-%' LIMIT 1), 'role', 'authenticated')::text, true), set_config('scope.who', 'admin', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope2_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
-- Expected values per surface and level: own (R1 / R2 / N1), all on my sites, Admin.
-- commissioning_items is the same at every level: it carries no owner (STOPPED, site-only).
WITH e(surface, r1, r2, n1, all_sites, admin) AS (VALUES
  ('quotes', 'Q-R1,Q-R1B', 'Q-R2', '', 'Q-R1,Q-R1B,Q-R2', 'Q-R1,Q-R1B,Q-R2,Q-S2'),
  ('quote_total', '150', '1000', '', '1150', '1157'),
  ('contracts', 'SC-R1', 'SC-R2', '', 'SC-R1,SC-R2', 'SC-R1,SC-R2'),
  ('projects', 'P-R1', 'P-R2', '', 'P-R1,P-R2', 'P-R1,P-R2'),
  ('jobs', 'J-R1', 'J-R2', '', 'J-R1,J-R2', 'J-R1,J-R2'),
  ('tasks', 'T-R1', 'T-R2', '', 'T-R1,T-R2', 'T-R1,T-R2'),
  ('deficiencies', 'D-R1', 'D-R2', '', 'D-R1,D-R2', 'D-R1,D-R2'),
  ('invoices', 'INV-R1', 'INV-R2', '', 'INV-R1,INV-R2', 'INV-R1,INV-R2'),
  ('purchase_orders', 'PO-S2-R1', 'PO-S2-R2', '', 'PO-S2-R1,PO-S2-R2', 'PO-S2-R1,PO-S2-R2'),
  ('rmas', 'RMA-S2-R1', 'RMA-S2-R2', '', 'RMA-S2-R1,RMA-S2-R2', 'RMA-S2-R1,RMA-S2-R2'),
  ('devices', 'DEV-R1', 'DEV-R2', '', 'DEV-R1,DEV-R2', 'DEV-R1,DEV-R2'),
  ('schedule', 'SJ-R1', 'SJ-R2', '', 'SJ-R1,SJ-R2', 'SJ-R1,SJ-R2'),
  ('commissioning_runs', '1', '1', '0', '2', '2'),
  ('commissioning_items', 'CI-R1,CI-R2', 'CI-R1,CI-R2', 'CI-R1,CI-R2', 'CI-R1,CI-R2', 'CI-R1,CI-R2'),
  ('attachments', 'ATT-R1', 'ATT-R2', '', 'ATT-R1,ATT-R2', 'ATT-R1,ATT-R2'),
  ('activity', 'ACT-R1', 'ACT-R2', '', 'ACT-R1,ACT-R2', 'ACT-R1,ACT-R2')
), tags(who, col) AS (VALUES
  ('r1', 'r1'), ('r2', 'r2'), ('n1', 'n1'),            -- own only (default)
  ('r1s', 'all_sites'), ('r2s', 'all_sites'), ('n1s', 'all_sites'), -- role widened
  ('r1o', 'all_sites'), ('r2o', 'r2'),                -- R1 alone widened by a user override
  ('r2d', 'r2'),                                      -- role widened, R2 denied: deny wins
  ('admin', 'admin')
), expected AS (
  SELECT t.who, e.surface, CASE t.col WHEN 'r1' THEN e.r1 WHEN 'r2' THEN e.r2 WHEN 'n1' THEN e.n1
                                      WHEN 'all_sites' THEN e.all_sites ELSE e.admin END AS want
  FROM tags t CROSS JOIN e
  UNION ALL VALUES ('r1', 'w_quote_as_r2', 'blocked'), ('r1', 'w_quote_own', 'allowed'),
    ('r1', 'w_update_r2_quote_rows', '0'), ('r1', 'w_self_override', 'blocked'), ('r1', 'w_self_grant', 'blocked')
), got AS (SELECT who, surface, want, coalesce(current_setting('scope.' || who || '__' || surface, true), '') AS got FROM expected)
SELECT 'FAIL' AS result, who, surface, got, want FROM got WHERE got <> want
UNION ALL SELECT 'SUMMARY', count(*) FILTER (WHERE got = want)::text || ' pass', count(*) FILTER (WHERE got <> want)::text || ' fail', count(*)::text || ' checks', '' FROM got;

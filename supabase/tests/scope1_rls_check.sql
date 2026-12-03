-- SCOPE-1 — RLS verification against the real database. Run INSIDE a transaction that is
-- ROLLED BACK (it creates test users and records), either:
--   • before applying: BEGIN; <0141 body without BEGIN/COMMIT>; <this file>; ROLLBACK;
--   • after applying:  BEGIN; <this file>; ROLLBACK;
-- It ends with one SELECT of every check: name | got | want. Nothing persists.
--
-- Fixture: ONE client "Scope Test Co" with sites S1, S2 and S4; another client "Other Co" with
-- site S3.
--   R1 (Sales Rep) holds S1 directly.  R2 (Sales Rep) holds S2 directly.
--   PM (Project Manager) holds S3 through a ROLE grant ("every Project Manager sees S3").
--   N1 (Sales Rep) holds nothing.  Jay (Admin) holds nothing explicitly and still sees all.
-- Each site has a quote, project, job, deficiency, invoice, contract, device, schedule job,
-- folder, attachment and activity; plus a site-less quote and invoice, a client-level contact
-- and a site contact, and a site event rolled up to the client (AUD-1).

-- ── fixtures (as the migration owner) ────────────────────────────────────────────
-- users (the signup trigger creates their profiles; activate them)
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('a1000000-0000-4000-8000-000000000001', 'scope1-r1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R1","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('a1000000-0000-4000-8000-000000000002', 'scope1-r2@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"R2","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('a1000000-0000-4000-8000-000000000003', 'scope1-pm@example.invalid', 'authenticated', 'authenticated', '{"role":"ProjectManager","first_name":"PM","last_name":"Test"}', now(), now());
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('a1000000-0000-4000-8000-000000000004', 'scope1-n1@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"N1","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active' WHERE id IN ('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000004');
-- clients and sites
INSERT INTO public.clients (id, name) VALUES ('c1000000-0000-4000-8000-000000000001', 'Scope Test Co'), ('c1000000-0000-4000-8000-000000000002', 'Other Co');
INSERT INTO public.sites (id, client_id, name) VALUES ('51000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'S1'), ('51000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'S2'), ('51000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000001', 'S4'), ('51000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000002', 'S3');
-- grants: R1→S1, R2→S2 (users); every Project Manager → S3 (role)
INSERT INTO public.site_assignments (site_id, user_id) VALUES ('51000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001'), ('51000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002');
INSERT INTO public.site_assignments (site_id, role) VALUES ('51000000-0000-4000-8000-000000000003', 'ProjectManager');
-- contacts: a client-level contact on C, and a site contact on S2
INSERT INTO public.contacts (client_id, site_id, first_name, last_name) VALUES ('c1000000-0000-4000-8000-000000000001', NULL, 'Client', 'Level'), ('c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002', 'Site2', 'Only');
-- site S1
INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-scope-s1', '{"name":"Q-S1"}', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title) VALUES ('b1000000-0000-4000-8000-000000000001', 'P-SCOPE-S1', 'integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'P-S1');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('b2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'main_job', 'J-S1');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'DEF-S1');
INSERT INTO public.invoices (opco, client_id, site_id, notes) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'INV-S1');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'SC-S1', 'monthly', current_date);
INSERT INTO public.devices (site_id, label) VALUES ('51000000-0000-4000-8000-000000000001', 'DEV-S1');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id) VALUES ('SJ-SCOPE-S1', 'SJ-S1', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001');
INSERT INTO public.schedule_audit (schedule_job_id, action, detail) SELECT id, 'created', '{"scope":"SA-S1"}'::jsonb FROM public.schedule_jobs WHERE reference = 'SJ-SCOPE-S1';
INSERT INTO public.attachment_folders (site_id, name, kind) VALUES ('51000000-0000-4000-8000-000000000001', 'F-S1', 'user_folder');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-scope-s1', 'scope/q1.pdf', 'ATT-S1');
INSERT INTO public.activity_log (entity_type, entity_id, action, parent_type, parent_id, entity_label) VALUES ('site', '51000000-0000-4000-8000-000000000001', 'update', 'client', 'c1000000-0000-4000-8000-000000000001', 'ACT-S1');
-- site S2
INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-scope-s2', '{"name":"Q-S2"}', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title) VALUES ('b1000000-0000-4000-8000-000000000002', 'P-SCOPE-S2', 'integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002', 'P-S2');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('b2000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'main_job', 'J-S2');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('b1000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'DEF-S2');
INSERT INTO public.invoices (opco, client_id, site_id, notes) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002', 'INV-S2');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002', 'SC-S2', 'monthly', current_date);
INSERT INTO public.devices (site_id, label) VALUES ('51000000-0000-4000-8000-000000000002', 'DEV-S2');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id) VALUES ('SJ-SCOPE-S2', 'SJ-S2', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002');
INSERT INTO public.schedule_audit (schedule_job_id, action, detail) SELECT id, 'created', '{"scope":"SA-S2"}'::jsonb FROM public.schedule_jobs WHERE reference = 'SJ-SCOPE-S2';
INSERT INTO public.attachment_folders (site_id, name, kind) VALUES ('51000000-0000-4000-8000-000000000002', 'F-S2', 'user_folder');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-scope-s2', 'scope/q2.pdf', 'ATT-S2');
INSERT INTO public.activity_log (entity_type, entity_id, action, parent_type, parent_id, entity_label) VALUES ('site', '51000000-0000-4000-8000-000000000002', 'update', 'client', 'c1000000-0000-4000-8000-000000000001', 'ACT-S2');
-- site S3
INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-scope-s3', '{"name":"Q-S3"}', 'c1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000003');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title) VALUES ('b1000000-0000-4000-8000-000000000003', 'P-SCOPE-S3', 'integrated_solutions', 'c1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000003', 'P-S3');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('b2000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000003', 'main_job', 'J-S3');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('b1000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-000000000003', 'DEF-S3');
INSERT INTO public.invoices (opco, client_id, site_id, notes) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000003', 'INV-S3');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000003', 'SC-S3', 'monthly', current_date);
INSERT INTO public.devices (site_id, label) VALUES ('51000000-0000-4000-8000-000000000003', 'DEV-S3');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id) VALUES ('SJ-SCOPE-S3', 'SJ-S3', 'c1000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000003');
INSERT INTO public.schedule_audit (schedule_job_id, action, detail) SELECT id, 'created', '{"scope":"SA-S3"}'::jsonb FROM public.schedule_jobs WHERE reference = 'SJ-SCOPE-S3';
INSERT INTO public.attachment_folders (site_id, name, kind) VALUES ('51000000-0000-4000-8000-000000000003', 'F-S3', 'user_folder');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-scope-s3', 'scope/q3.pdf', 'ATT-S3');
INSERT INTO public.activity_log (entity_type, entity_id, action, parent_type, parent_id, entity_label) VALUES ('site', '51000000-0000-4000-8000-000000000003', 'update', 'client', 'c1000000-0000-4000-8000-000000000002', 'ACT-S3');
-- site S4
INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-scope-s4', '{"name":"Q-S4"}', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, title) VALUES ('b1000000-0000-4000-8000-000000000004', 'P-SCOPE-S4', 'integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004', 'P-S4');
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('b2000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000004', 'main_job', 'J-S4');
INSERT INTO public.job_deficiencies (project_id, job_id, title) VALUES ('b1000000-0000-4000-8000-000000000004', 'b2000000-0000-4000-8000-000000000004', 'DEF-S4');
INSERT INTO public.invoices (opco, client_id, site_id, notes) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004', 'INV-S4');
INSERT INTO public.service_contracts (opco, client_id, site_id, name, cadence, start_date) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004', 'SC-S4', 'monthly', current_date);
INSERT INTO public.devices (site_id, label) VALUES ('51000000-0000-4000-8000-000000000004', 'DEV-S4');
INSERT INTO public.schedule_jobs (reference, title, client_id, site_id) VALUES ('SJ-SCOPE-S4', 'SJ-S4', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004');
INSERT INTO public.schedule_audit (schedule_job_id, action, detail) SELECT id, 'created', '{"scope":"SA-S4"}'::jsonb FROM public.schedule_jobs WHERE reference = 'SJ-SCOPE-S4';
INSERT INTO public.attachment_folders (site_id, name, kind) VALUES ('51000000-0000-4000-8000-000000000004', 'F-S4', 'user_folder');
INSERT INTO public.attachments (entity_type, entity_id, path, filename) VALUES ('quote', 'q-scope-s4', 'scope/q4.pdf', 'ATT-S4');
INSERT INTO public.activity_log (entity_type, entity_id, action, parent_type, parent_id, entity_label) VALUES ('site', '51000000-0000-4000-8000-000000000004', 'update', 'client', 'c1000000-0000-4000-8000-000000000001', 'ACT-S4');
-- site-less records: a quote and an invoice on client C with no site (Admin-only)
INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-scope-nosite', '{"name":"Q-NOSITE"}', 'c1000000-0000-4000-8000-000000000001', NULL);
INSERT INTO public.invoices (opco, client_id, notes) VALUES ('integrated_solutions', 'c1000000-0000-4000-8000-000000000001', 'INV-NOSITE');
INSERT INTO public.activity_log (entity_type, entity_id, action, entity_label) VALUES ('client', 'c1000000-0000-4000-8000-000000000001', 'update', 'ACT-CLIENT');

-- ── the surfaces: each row is the query a read path runs (same table, same filter) ──
-- A throwaway table, created and dropped inside the rolled-back transaction.
CREATE TABLE public.nx_scope_check_surface (name text PRIMARY KEY, q text NOT NULL);
ALTER TABLE public.nx_scope_check_surface ENABLE ROW LEVEL SECURITY;
CREATE POLICY nx_scope_check_surface_read ON public.nx_scope_check_surface FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.nx_scope_check_surface TO authenticated;
INSERT INTO public.nx_scope_check_surface (name, q) VALUES
  ('clients_list', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.clients WHERE name IN (''Scope Test Co'',''Other Co'')'),
  ('client_sites', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.sites WHERE client_id = ''c1000000-0000-4000-8000-000000000001'''),
  ('sites_list', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.sites WHERE name IN (''S1'',''S2'',''S3'',''S4'')'),
  ('client_contacts', 'SELECT string_agg(first_name, '','' ORDER BY first_name) FROM public.contacts WHERE client_id = ''c1000000-0000-4000-8000-000000000001'''),
  ('quotes', 'SELECT string_agg(data->>''name'', '','' ORDER BY data->>''name'') FROM public.quotes WHERE id LIKE ''q-scope-%'''),
  ('search_clients', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.clients WHERE name ILIKE ''%co%'' AND name IN (''Scope Test Co'',''Other Co'')'),
  ('search_quotes', 'SELECT string_agg(data->>''name'', '','' ORDER BY data->>''name'') FROM public.quotes WHERE id LIKE ''q-scope-%'' AND data->>''name'' ILIKE ''%q-s%'''),
  ('dash_quote_count', 'SELECT count(*)::text FROM public.quotes WHERE id LIKE ''q-scope-%'''),
  ('dash_project_count', 'SELECT count(*)::text FROM public.projects WHERE project_number LIKE ''P-SCOPE-%'''),
  ('projects', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.projects WHERE project_number LIKE ''P-SCOPE-%'''),
  ('jobs', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.project_jobs WHERE title LIKE ''J-S%'''),
  ('deficiencies', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.job_deficiencies WHERE title LIKE ''DEF-S%'''),
  ('invoices', 'SELECT string_agg(notes, '','' ORDER BY notes) FROM public.invoices WHERE notes LIKE ''INV-%'''),
  ('contracts', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.service_contracts WHERE name LIKE ''SC-S%'''),
  ('devices', 'SELECT string_agg(label, '','' ORDER BY label) FROM public.devices WHERE label LIKE ''DEV-S%'''),
  ('schedule', 'SELECT string_agg(title, '','' ORDER BY title) FROM public.schedule_jobs WHERE reference LIKE ''SJ-SCOPE-%'''),
  ('schedule_audit', 'SELECT string_agg(detail->>''scope'', '','' ORDER BY detail->>''scope'') FROM public.schedule_audit WHERE detail->>''scope'' LIKE ''SA-%'''),
  ('folders', 'SELECT string_agg(name, '','' ORDER BY name) FROM public.attachment_folders WHERE name LIKE ''F-S%'''),
  ('attachments', 'SELECT string_agg(filename, '','' ORDER BY filename) FROM public.attachments WHERE filename LIKE ''ATT-S%'''),
  ('client_timeline', 'SELECT string_agg(entity_label, '','' ORDER BY entity_label) FROM public.activity_log WHERE (entity_type=''client'' AND entity_id=''c1000000-0000-4000-8000-000000000001'') OR (parent_type=''client'' AND parent_id=''c1000000-0000-4000-8000-000000000001'')'),
  ('activity_feed_export', 'SELECT string_agg(entity_label, '','' ORDER BY entity_label) FROM public.activity_log WHERE entity_label LIKE ''ACT-%'''),
  ('report_invoice_count', 'SELECT count(*)::text FROM public.invoices WHERE notes LIKE ''INV-%'''),
  ('balance_snapshots', 'SELECT CASE WHEN count(*) > 0 THEN ''some'' ELSE ''none'' END FROM public.balance_snapshots'),
  ('client_invitations', 'SELECT CASE WHEN count(*) > 0 THEN ''some'' ELSE ''none'' END FROM public.client_invitations');

-- ── run every surface as each user; results go into transaction-local settings ─────
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'a1000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true), set_config('scope.who', 'r1', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope_check_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
-- writes as R1 (each in its own subtransaction)
DO $d$ BEGIN INSERT INTO public.clients (name) VALUES ('Rep Made Co'); PERFORM set_config('scope.r1__insert_client', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__insert_client', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.sites (client_id, name) VALUES ('c1000000-0000-4000-8000-000000000001', 'Rep Site'); PERFORM set_config('scope.r1__insert_site_on_C', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__insert_site_on_C', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-rep-s2', '{}', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000002'); PERFORM set_config('scope.r1__insert_quote_on_S2', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__insert_quote_on_S2', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-rep-s1', '{}', 'c1000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001'); PERFORM set_config('scope.r1__insert_quote_on_S1', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__insert_quote_on_S1', 'blocked', true); END $d$;
DO $d$ BEGIN INSERT INTO public.quotes (id, data, client_id, site_id) VALUES ('q-rep-ns', '{}', 'c1000000-0000-4000-8000-000000000001', NULL); PERFORM set_config('scope.r1__insert_quote_no_site', 'allowed', true); EXCEPTION WHEN others THEN PERFORM set_config('scope.r1__insert_quote_no_site', 'blocked', true); END $d$;
DO $d$ DECLARE n int; BEGIN UPDATE public.quotes SET data = data WHERE id = 'q-scope-s2'; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('scope.r1__update_quote_S2_rows', n::text, true); END $d$;
DO $d$ DECLARE n int; BEGIN UPDATE public.quotes SET data = data WHERE id = 'q-scope-s1'; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('scope.r1__update_quote_S1_rows', n::text, true); END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true), set_config('request.jwt.claims', json_build_object('sub', 'a1000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true), set_config('scope.who', 'r2', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope_check_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000003', true), set_config('request.jwt.claims', json_build_object('sub', 'a1000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true), set_config('scope.who', 'pm', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope_check_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000004', true), set_config('request.jwt.claims', json_build_object('sub', 'a1000000-0000-4000-8000-000000000004', 'role', 'authenticated')::text, true), set_config('scope.who', 'n1', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope_check_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.profiles WHERE role = 'Admin' AND status = 'Active' AND email NOT LIKE 'scope1-%' LIMIT 1), true), set_config('request.jwt.claims', json_build_object('sub', (SELECT id::text FROM public.profiles WHERE role = 'Admin' AND status = 'Active' AND email NOT LIKE 'scope1-%' LIMIT 1), 'role', 'authenticated')::text, true), set_config('scope.who', 'admin', true);
SET LOCAL ROLE authenticated;
DO $d$ DECLARE r record; v text; BEGIN FOR r IN SELECT name, q FROM public.nx_scope_check_surface LOOP EXECUTE r.q INTO v; PERFORM set_config('scope.' || current_setting('scope.who') || '__' || r.name, coalesce(v, ''), true); END LOOP; END $d$;
RESET ROLE;

-- ── results: failures listed, then a pass count ─────────────────────────────────
WITH expected(who, surface, want) AS (VALUES
  ('r1', 'clients_list', 'Scope Test Co'),
  ('r1', 'client_sites', 'S1'),
  ('r1', 'sites_list', 'S1'),
  ('r1', 'client_contacts', 'Client'),
  ('r1', 'quotes', 'Q-S1'),
  ('r1', 'search_clients', 'Scope Test Co'),
  ('r1', 'search_quotes', 'Q-S1'),
  ('r1', 'dash_quote_count', '1'),
  ('r1', 'dash_project_count', '1'),
  ('r1', 'projects', 'P-S1'),
  ('r1', 'jobs', 'J-S1'),
  ('r1', 'deficiencies', 'DEF-S1'),
  ('r1', 'invoices', 'INV-S1'),
  ('r1', 'contracts', 'SC-S1'),
  ('r1', 'devices', 'DEV-S1'),
  ('r1', 'schedule', 'SJ-S1'),
  ('r1', 'schedule_audit', 'SA-S1'),
  ('r1', 'folders', 'F-S1'),
  ('r1', 'attachments', 'ATT-S1'),
  ('r1', 'client_timeline', 'ACT-CLIENT,ACT-S1'),
  ('r1', 'activity_feed_export', 'ACT-CLIENT,ACT-S1'),
  ('r1', 'report_invoice_count', '1'),
  ('r1', 'balance_snapshots', 'none'),
  ('r1', 'client_invitations', 'none'),
  ('r1', 'insert_client', 'blocked'),
  ('r1', 'insert_site_on_C', 'blocked'),
  ('r1', 'insert_quote_on_S2', 'blocked'),
  ('r1', 'insert_quote_on_S1', 'allowed'),
  ('r1', 'insert_quote_no_site', 'blocked'),
  ('r1', 'update_quote_S2_rows', '0'),
  ('r1', 'update_quote_S1_rows', '1'),
  ('r2', 'clients_list', 'Scope Test Co'),
  ('r2', 'client_sites', 'S2'),
  ('r2', 'sites_list', 'S2'),
  ('r2', 'client_contacts', 'Client,Site2'),
  ('r2', 'quotes', 'Q-S2'),
  ('r2', 'search_clients', 'Scope Test Co'),
  ('r2', 'search_quotes', 'Q-S2'),
  ('r2', 'dash_quote_count', '1'),
  ('r2', 'dash_project_count', '1'),
  ('r2', 'projects', 'P-S2'),
  ('r2', 'jobs', 'J-S2'),
  ('r2', 'deficiencies', 'DEF-S2'),
  ('r2', 'invoices', 'INV-S2'),
  ('r2', 'contracts', 'SC-S2'),
  ('r2', 'devices', 'DEV-S2'),
  ('r2', 'schedule', 'SJ-S2'),
  ('r2', 'schedule_audit', 'SA-S2'),
  ('r2', 'folders', 'F-S2'),
  ('r2', 'attachments', 'ATT-S2'),
  ('r2', 'client_timeline', 'ACT-CLIENT,ACT-S2'),
  ('r2', 'activity_feed_export', 'ACT-CLIENT,ACT-S2'),
  ('r2', 'report_invoice_count', '1'),
  ('r2', 'balance_snapshots', 'none'),
  ('r2', 'client_invitations', 'none'),
  ('pm', 'clients_list', 'Other Co'),
  ('pm', 'client_sites', ''),
  ('pm', 'sites_list', 'S3'),
  ('pm', 'client_contacts', ''),
  ('pm', 'quotes', 'Q-S3'),
  ('pm', 'search_clients', 'Other Co'),
  ('pm', 'search_quotes', 'Q-S3'),
  ('pm', 'dash_quote_count', '1'),
  ('pm', 'dash_project_count', '1'),
  ('pm', 'projects', 'P-S3'),
  ('pm', 'jobs', 'J-S3'),
  ('pm', 'deficiencies', 'DEF-S3'),
  ('pm', 'invoices', 'INV-S3'),
  ('pm', 'contracts', 'SC-S3'),
  ('pm', 'devices', 'DEV-S3'),
  ('pm', 'schedule', 'SJ-S3'),
  ('pm', 'schedule_audit', 'SA-S3'),
  ('pm', 'folders', 'F-S3'),
  ('pm', 'attachments', 'ATT-S3'),
  ('pm', 'client_timeline', ''),
  ('pm', 'activity_feed_export', 'ACT-S3'),
  ('pm', 'report_invoice_count', '1'),
  ('pm', 'balance_snapshots', 'none'),
  ('pm', 'client_invitations', 'none'),
  ('n1', 'clients_list', ''),
  ('n1', 'client_sites', ''),
  ('n1', 'sites_list', ''),
  ('n1', 'client_contacts', ''),
  ('n1', 'quotes', ''),
  ('n1', 'search_clients', ''),
  ('n1', 'search_quotes', ''),
  ('n1', 'dash_quote_count', '0'),
  ('n1', 'dash_project_count', '0'),
  ('n1', 'projects', ''),
  ('n1', 'jobs', ''),
  ('n1', 'deficiencies', ''),
  ('n1', 'invoices', ''),
  ('n1', 'contracts', ''),
  ('n1', 'devices', ''),
  ('n1', 'schedule', ''),
  ('n1', 'schedule_audit', ''),
  ('n1', 'folders', ''),
  ('n1', 'attachments', ''),
  ('n1', 'client_timeline', ''),
  ('n1', 'activity_feed_export', ''),
  ('n1', 'report_invoice_count', '0'),
  ('n1', 'balance_snapshots', 'none'),
  ('n1', 'client_invitations', 'none'),
  ('admin', 'clients_list', 'Other Co,Scope Test Co'),
  ('admin', 'client_sites', 'S1,S2,S4'),
  ('admin', 'sites_list', 'S1,S2,S3,S4'),
  ('admin', 'client_contacts', 'Client,Site2'),
  ('admin', 'quotes', 'Q-NOSITE,Q-S1,Q-S2,Q-S3,Q-S4'),
  ('admin', 'search_clients', 'Other Co,Scope Test Co'),
  ('admin', 'search_quotes', 'Q-S1,Q-S2,Q-S3,Q-S4'),
  ('admin', 'dash_quote_count', '5'),
  ('admin', 'dash_project_count', '4'),
  ('admin', 'projects', 'P-S1,P-S2,P-S3,P-S4'),
  ('admin', 'jobs', 'J-S1,J-S2,J-S3,J-S4'),
  ('admin', 'deficiencies', 'DEF-S1,DEF-S2,DEF-S3,DEF-S4'),
  ('admin', 'invoices', 'INV-NOSITE,INV-S1,INV-S2,INV-S3,INV-S4'),
  ('admin', 'contracts', 'SC-S1,SC-S2,SC-S3,SC-S4'),
  ('admin', 'devices', 'DEV-S1,DEV-S2,DEV-S3,DEV-S4'),
  ('admin', 'schedule', 'SJ-S1,SJ-S2,SJ-S3,SJ-S4'),
  ('admin', 'schedule_audit', 'SA-S1,SA-S2,SA-S3,SA-S4'),
  ('admin', 'folders', 'F-S1,F-S2,F-S3,F-S4'),
  ('admin', 'attachments', 'ATT-S1,ATT-S2,ATT-S3,ATT-S4'),
  ('admin', 'client_timeline', 'ACT-CLIENT,ACT-S1,ACT-S2,ACT-S4'),
  ('admin', 'activity_feed_export', 'ACT-CLIENT,ACT-S1,ACT-S2,ACT-S3,ACT-S4'),
  ('admin', 'report_invoice_count', '5')
), got AS (SELECT who, surface, want, coalesce(current_setting('scope.' || who || '__' || surface, true), '') AS got FROM expected)
SELECT 'FAIL' AS result, who, surface, got, want FROM got WHERE got <> want
UNION ALL SELECT 'SUMMARY', count(*) FILTER (WHERE got = want)::text || ' pass', count(*) FILTER (WHERE got <> want)::text || ' fail', count(*)::text || ' checks', '' FROM got;

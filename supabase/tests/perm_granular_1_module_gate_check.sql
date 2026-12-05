-- PERM-GRANULAR-1 (1a) — proof that the module permission gates before the scope
-- level in the database (migration 0151). Run against the live database: it opens a
-- transaction, adds fixtures, runs every check as a Warehouse user at COMPANY-WIDE
-- level (the widest non-Admin scope), and ends with RAISE EXCEPTION carrying the
-- result, so everything rolls back.
--
-- For each gated module, denying `<module>:view` to that one person must hide that
-- module's records (and only those), while every other module stays visible. Clients
-- are deliberately not gated (context names) and must stay visible throughout.
-- Expected result: "151 checks ... FAILS: none".
-- (The pre-apply dry run also compared every live user's visible rows before and
-- after the migration: identical, except a project-less vendor bill — a fixture —
-- that the Sales Rep could read only because that table was open to every
-- signed-in user. There are no real vendor bills.)
BEGIN;
CREATE FUNCTION public.pg1_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('pg1.' || k, coalesce(v, '∅'), true); EXCEPTION WHEN others THEN PERFORM set_config('pg1.' || k, 'ERROR: ' || SQLERRM, true); END $f$;
CREATE FUNCTION public.pg1_w(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE n int; BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; PERFORM set_config('pg1.' || k, CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END, true); EXCEPTION WHEN others THEN PERFORM set_config('pg1.' || k, 'blocked', true); END $f$;
GRANT EXECUTE ON FUNCTION public.pg1_q(text, text), public.pg1_w(text, text) TO authenticated;
SELECT set_config('pg1.c', (SELECT id::text FROM public.clients WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg1.s', (SELECT id::text FROM public.sites WHERE deleted_at IS NULL AND client_id = current_setting('pg1.c')::uuid ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg1.admin', (SELECT id FROM public.profiles WHERE role='Admin' AND status='Active' ORDER BY created_at LIMIT 1)::text, true);
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES ('f7100000-0000-4000-8000-000000000001', 'pg1-wh@example.invalid', 'authenticated', 'authenticated', '{"role":"Warehouse","first_name":"WH","last_name":"Test"}', now(), now());
UPDATE public.profiles SET status = 'Active', role = 'Warehouse' WHERE id = 'f7100000-0000-4000-8000-000000000001';
INSERT INTO public.vendors (id, name) VALUES ('f7140000-0000-4000-8000-000000000001', 'PG1 vendor');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, created_by) VALUES ('f7130000-0000-4000-8000-000000000001', 'PG1-P-1', 'guardian', current_setting('pg1.c')::uuid, current_setting('pg1.s')::uuid, current_setting('pg1.admin')::uuid);
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('f7130000-0000-4000-8000-000000000002', 'f7130000-0000-4000-8000-000000000001', 'main_job', 'PG1 job');
INSERT INTO public.project_deposits (project_id, amount, method, received_at) VALUES ('f7130000-0000-4000-8000-000000000001', 100, 'cheque', '2027-01-01');
INSERT INTO public.invoices (id, opco, client_id, site_id, created_by) VALUES ('f7110000-0000-4000-8000-000000000001', 'guardian', current_setting('pg1.c')::uuid, current_setting('pg1.s')::uuid, current_setting('pg1.admin')::uuid);
INSERT INTO public.invoice_payments (invoice_id, amount, method, paid_at) VALUES ('f7110000-0000-4000-8000-000000000001', 10, 'cheque', '2027-01-01');
INSERT INTO public.vendor_bills (vendor_id, bill_number, bill_date) VALUES ('f7140000-0000-4000-8000-000000000001', 'PG1-B-1', '2027-01-01');
INSERT INTO public.purchase_orders (id, po_number, vendor_id, created_by) VALUES ('f7120000-0000-4000-8000-000000000001', 'PG1-PO-1', 'f7140000-0000-4000-8000-000000000001', current_setting('pg1.admin')::uuid);
INSERT INTO public.rmas (rma_number, vendor_id, vendor_name, reason, created_by) VALUES ('PG1-RMA-1', 'f7140000-0000-4000-8000-000000000001', 'PG1 vendor', 'test', current_setting('pg1.admin')::uuid);
INSERT INTO public.devices (site_id, created_by) VALUES (current_setting('pg1.s')::uuid, current_setting('pg1.admin')::uuid);
INSERT INTO public.schedule_jobs (reference, title, site_id, created_by) VALUES ('PG1-SJ-1', 'PG1 visit', current_setting('pg1.s')::uuid, current_setting('pg1.admin')::uuid);
INSERT INTO public.service_contracts (id, opco, client_id, site_id, name, cadence, start_date, created_by, sold_by) VALUES ('f7150000-0000-4000-8000-000000000001', 'guardian', current_setting('pg1.c')::uuid, current_setting('pg1.s')::uuid, 'PG1 K', 'monthly', '2027-01-01', current_setting('pg1.admin')::uuid, current_setting('pg1.admin')::uuid);
INSERT INTO public.service_contract_lines (contract_id, description, amount) VALUES ('f7150000-0000-4000-8000-000000000001', 'Monitoring', 50);
SELECT set_config('pg1.quote1', (SELECT id FROM public.quotes ORDER BY id LIMIT 1), true);
SELECT set_config('pg1.tot_quotes', (SELECT count(*)::text FROM public.quotes), true);
SELECT set_config('pg1.tot_clients', (SELECT count(*)::text FROM public.clients), true);
SELECT set_config('pg1.tot_q_activity', (SELECT count(*)::text FROM public.activity_log WHERE entity_type = 'quote'), true);
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES ('f7100000-0000-4000-8000-000000000001', 'records', 'viewCompany', 'granted', 'PG1 check'), ('f7100000-0000-4000-8000-000000000001', 'records', 'viewAllContracts', 'granted', 'PG1 check');
CREATE FUNCTION public.pg1_probe(p text) RETURNS void LANGUAGE plpgsql AS $pf$ BEGIN
  PERFORM public.pg1_q(p || '_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
  PERFORM public.pg1_q(p || '_quote_entity', $q$SELECT public.nx_can_see_entity('quote', current_setting('pg1.quote1'))::text$q$);
  PERFORM public.pg1_q(p || '_quote_activity', $q$SELECT count(*)::text FROM public.activity_log WHERE entity_type = 'quote'$q$);
  PERFORM public.pg1_q(p || '_projects', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f7130000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_jobs', $q$SELECT count(*)::text FROM public.project_jobs WHERE id = 'f7130000-0000-4000-8000-000000000002'$q$);
  PERFORM public.pg1_q(p || '_deposits', $q$SELECT count(*)::text FROM public.project_deposits WHERE project_id = 'f7130000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_invoices', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f7110000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_payments', $q$SELECT count(*)::text FROM public.invoice_payments WHERE invoice_id = 'f7110000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_bills', $q$SELECT count(*)::text FROM public.vendor_bills WHERE bill_number = 'PG1-B-1'$q$);
  PERFORM public.pg1_q(p || '_pos', $q$SELECT count(*)::text FROM public.purchase_orders WHERE id = 'f7120000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_rmas', $q$SELECT count(*)::text FROM public.rmas WHERE rma_number = 'PG1-RMA-1'$q$);
  PERFORM public.pg1_q(p || '_devices', $q$SELECT count(*)::text FROM public.devices WHERE created_by = current_setting('pg1.admin')::uuid$q$);
  PERFORM public.pg1_q(p || '_sched', $q$SELECT count(*)::text FROM public.schedule_jobs WHERE reference = 'PG1-SJ-1'$q$);
  PERFORM public.pg1_q(p || '_contracts', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f7150000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_contract_lines', $q$SELECT count(*)::text FROM public.service_contract_lines WHERE contract_id = 'f7150000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg1_q(p || '_clients', $q$SELECT count(*)::text FROM public.clients$q$);
END $pf$;
GRANT EXECUTE ON FUNCTION public.pg1_probe(text) TO authenticated;
CREATE FUNCTION public.pg1_scenario(p text, mod text) RETURNS void LANGUAGE plpgsql AS $sc$ BEGIN
  IF mod IS NOT NULL THEN
    INSERT INTO public.user_permission_overrides (id, user_id, resource, action, state, reason) VALUES ('f7160000-0000-4000-8000-000000000099', 'f7100000-0000-4000-8000-000000000001', mod, 'view', 'denied', 'PG1 check');
  END IF;
  PERFORM set_config('request.jwt.claim.sub', 'f7100000-0000-4000-8000-000000000001', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'f7100000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.pg1_probe(p);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claims', '{}', true);
  DELETE FROM public.user_permission_overrides WHERE id = 'f7160000-0000-4000-8000-000000000099';
END $sc$;
SELECT public.pg1_scenario('open', NULL);
SELECT public.pg1_scenario('deny_quotes', 'quotes');
SELECT public.pg1_scenario('deny_projects', 'projects');
SELECT public.pg1_scenario('deny_financials', 'financials');
SELECT public.pg1_scenario('deny_purchaseOrders', 'purchaseOrders');
SELECT public.pg1_scenario('deny_rmas', 'rmas');
SELECT public.pg1_scenario('deny_devices', 'devices');
SELECT public.pg1_scenario('deny_scheduling', 'scheduling');
SELECT public.pg1_scenario('deny_clients', 'clients');
-- Writes follow the gate too: with quotes:view denied the quote can't be changed or deleted.
INSERT INTO public.user_permission_overrides (id, user_id, resource, action, state, reason) VALUES ('f7170000-0000-4000-8000-000000000001', 'f7100000-0000-4000-8000-000000000001', 'quotes', 'view', 'denied', 'PG1 check');
SELECT set_config('request.jwt.claim.sub', 'f7100000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f7100000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.pg1_w('deny_quotes_update', $q$UPDATE public.quotes SET name = name WHERE id = current_setting('pg1.quote1')$q$);
SELECT public.pg1_w('deny_quotes_delete', $q$DELETE FROM public.quotes WHERE id = current_setting('pg1.quote1')$q$);
SELECT public.pg1_q('deny_level', $q$SELECT public.nx_record_level()$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
DELETE FROM public.user_permission_overrides WHERE id = 'f7170000-0000-4000-8000-000000000001';
SELECT set_config('request.jwt.claim.sub', 'f7100000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', json_build_object('sub', 'f7100000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.pg1_w('allow_quotes_update', $q$UPDATE public.quotes SET name = name WHERE id = current_setting('pg1.quote1')$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
SELECT set_config('request.jwt.claim.sub', current_setting('pg1.admin'), true), set_config('request.jwt.claims', json_build_object('sub', current_setting('pg1.admin'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.pg1_q('admin_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
SELECT public.pg1_q('admin_invoices', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f7110000-0000-4000-8000-000000000001'$q$);
SELECT public.pg1_q('admin_contracts', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f7150000-0000-4000-8000-000000000001'$q$);
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
DO $res$
DECLARE r record; got text; want text; n int := 0; fails text := '';
  probes text[] := ARRAY['quotes','quote_entity','quote_activity','projects','jobs','deposits','invoices','payments','bills','pos','rmas','devices','sched','contracts','contract_lines','clients'];
  pr text; sc text; closes text;
BEGIN
  FOR sc, closes IN SELECT * FROM (VALUES ('open',''), ('deny_quotes','quotes,quote_entity,quote_activity'), ('deny_projects','projects,jobs,deposits'),
      ('deny_financials','invoices,payments,bills,deposits'), ('deny_purchaseOrders','pos'), ('deny_rmas','rmas'), ('deny_devices','devices'),
      ('deny_scheduling','sched'), ('deny_clients','contracts,contract_lines')) v(a, b) LOOP
    FOREACH pr IN ARRAY probes LOOP
      want := CASE
        WHEN pr = 'clients' THEN current_setting('pg1.tot_clients')
        WHEN pr = ANY (string_to_array(closes, ',')) THEN CASE WHEN pr = 'quote_entity' THEN 'false' ELSE '0' END
        WHEN pr = 'quotes' THEN current_setting('pg1.tot_quotes')
        WHEN pr = 'quote_activity' THEN current_setting('pg1.tot_q_activity')
        WHEN pr = 'quote_entity' THEN 'true'
        ELSE '1' END;
      got := current_setting('pg1.' || sc || '_' || pr, true);
      n := n + 1;
      IF got IS DISTINCT FROM want THEN fails := fails || sc || '_' || pr || ' got ' || coalesce(got, '?') || ' want ' || want || '; '; END IF;
    END LOOP;
  END LOOP;
  FOR r IN SELECT * FROM (VALUES ('deny_quotes_update', 'no rows'), ('deny_quotes_delete', 'no rows'), ('deny_level', 'company'), ('allow_quotes_update', 'allowed'),
    ('admin_quotes', current_setting('pg1.tot_quotes')), ('admin_invoices', '1'), ('admin_contracts', '1')) t(k, w) LOOP
    got := current_setting('pg1.' || r.k, true); n := n + 1;
    IF got IS DISTINCT FROM r.w THEN fails := fails || r.k || ' got ' || coalesce(got, '?') || ' want ' || r.w || '; '; END IF;
  END LOOP;
  RAISE EXCEPTION 'PG1 MODULE GATE CHECK (rolled back): % checks; quotes %, clients %; FAILS: %',
    n, current_setting('pg1.tot_quotes'), current_setting('pg1.tot_clients'), CASE WHEN fails = '' THEN 'none' ELSE fails END;
END $res$;
ROLLBACK;

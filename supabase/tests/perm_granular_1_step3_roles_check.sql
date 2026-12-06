-- PERM-GRANULAR-1 Step 3 — Warehouse and Accountant, proven live (migration 0158).
-- Opens a transaction, adds a Warehouse and an Accountant with the ROLE BASELINE only (no
-- per-person overrides), a project + line item (cost 40 / price 100), an invoice and a
-- service contract sold by someone else, runs every check as each, and ends with RAISE
-- EXCEPTION carrying the result, so everything rolls back.
--   Warehouse: company-wide; NO quote; the project and its selling price but NOT its cost;
--     every site; no invoice; no service contract; scheduling; add stock + reverse receipt.
--   Accountant: company-wide; every quote; project cost; every site; every invoice; EVERY
--     service contract (not the seller); no scheduling; no stock tasks.
-- Expected: "21 checks … FAILS: none".
BEGIN;
CREATE FUNCTION public.pg3_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('pg3.' || k, coalesce(v, 'none'), true); EXCEPTION WHEN others THEN PERFORM set_config('pg3.' || k, 'ERROR', true); END $f$;
GRANT EXECUTE ON FUNCTION public.pg3_q(text, text) TO authenticated;
SELECT set_config('pg3.c', (SELECT id::text FROM public.clients WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg3.s', (SELECT id::text FROM public.sites WHERE deleted_at IS NULL AND client_id = current_setting('pg3.c')::uuid ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg3.admin', (SELECT id FROM public.profiles WHERE role='Admin' AND status='Active' ORDER BY created_at LIMIT 1)::text, true);
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES
  ('f7300000-0000-4000-8000-000000000001', 'pg3-wh@example.invalid', 'authenticated', 'authenticated', '{"role":"Warehouse","first_name":"WH","last_name":"T"}', now(), now()),
  ('f7300000-0000-4000-8000-000000000002', 'pg3-acc@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"Acc","last_name":"T"}', now(), now());
UPDATE public.profiles p SET status = 'Active', role = v.r FROM (VALUES ('f7300000-0000-4000-8000-000000000001'::uuid, 'Warehouse'), ('f7300000-0000-4000-8000-000000000002'::uuid, 'Accountant')) v(id, r) WHERE p.id = v.id;
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, created_by) VALUES ('f7330000-0000-4000-8000-000000000001', 'PG3-P-1', 'guardian', current_setting('pg3.c')::uuid, current_setting('pg3.s')::uuid, current_setting('pg3.admin')::uuid);
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('f7330000-0000-4000-8000-000000000002', 'f7330000-0000-4000-8000-000000000001', 'main_job', 'PG3 job');
INSERT INTO public.job_line_items (id, job_id, line_kind, description, quantity, unit_cost, unit_price) VALUES ('f7330000-0000-4000-8000-000000000004', 'f7330000-0000-4000-8000-000000000002', 'part', 'PG3 part', 1, 40, 100);
INSERT INTO public.invoices (id, opco, client_id, site_id, created_by) VALUES ('f7310000-0000-4000-8000-000000000001', 'guardian', current_setting('pg3.c')::uuid, current_setting('pg3.s')::uuid, current_setting('pg3.admin')::uuid);
INSERT INTO public.service_contracts (id, opco, client_id, site_id, name, cadence, start_date, created_by, sold_by) VALUES ('f7350000-0000-4000-8000-000000000001', 'guardian', current_setting('pg3.c')::uuid, current_setting('pg3.s')::uuid, 'PG3 K', 'monthly', '2027-01-01', current_setting('pg3.admin')::uuid, current_setting('pg3.admin')::uuid);
SELECT set_config('pg3.tot_quotes', (SELECT count(*)::text FROM public.quotes), true);
SELECT set_config('pg3.tot_sites', (SELECT count(*)::text FROM public.sites WHERE deleted_at IS NULL), true);
CREATE FUNCTION public.pg3_probe(p text) RETURNS void LANGUAGE plpgsql AS $pf$ BEGIN
  PERFORM public.pg3_q(p || '_level', $q$SELECT public.nx_record_level()$q$);
  PERFORM public.pg3_q(p || '_quotes', $q$SELECT count(*)::text FROM public.quotes$q$);
  PERFORM public.pg3_q(p || '_project', $q$SELECT count(*)::text FROM public.projects WHERE id = 'f7330000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg3_q(p || '_li_price', $q$SELECT (unit_price = 100)::text FROM public.job_line_items WHERE id = 'f7330000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg3_q(p || '_li_cost', $q$SELECT (unit_cost = 40)::text FROM public.nx_line_item_costs(ARRAY['f7330000-0000-4000-8000-000000000004'::uuid])$q$);
  PERFORM public.pg3_q(p || '_sites', $q$SELECT count(*)::text FROM public.sites WHERE deleted_at IS NULL$q$);
  PERFORM public.pg3_q(p || '_invoice', $q$SELECT count(*)::text FROM public.invoices WHERE id = 'f7310000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg3_q(p || '_contract', $q$SELECT count(*)::text FROM public.service_contracts WHERE id = 'f7350000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg3_q(p || '_sched', $q$SELECT public.nx_has_perm('scheduling', 'view')::text$q$);
  PERFORM public.pg3_q(p || '_addstock', $q$SELECT public.nx_has_perm('inventory', 'manage')::text$q$);
  PERFORM public.pg3_q(p || '_reverse', $q$SELECT public.nx_has_perm('purchaseOrders', 'delete')::text$q$);
END $pf$;
GRANT EXECUTE ON FUNCTION public.pg3_probe(text) TO authenticated;
CREATE FUNCTION public.pg3_as(p text, u text) RETURNS void LANGUAGE plpgsql AS $sc$ BEGIN
  PERFORM set_config('request.jwt.claim.sub', u, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated; PERFORM public.pg3_probe(p); RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claims', '{}', true);
END $sc$;
SELECT public.pg3_as('wh', 'f7300000-0000-4000-8000-000000000001');
SELECT public.pg3_as('acc', 'f7300000-0000-4000-8000-000000000002');
DO $res$ DECLARE k text; want text; got text; n int := 0; fails text := ''; BEGIN
  FOR k, want IN SELECT * FROM (VALUES
    ('wh_level','company'), ('wh_quotes','0'), ('wh_project','1'), ('wh_li_price','true'), ('wh_li_cost','none'),
    ('wh_sites', current_setting('pg3.tot_sites')), ('wh_invoice','0'), ('wh_contract','0'), ('wh_sched','true'),
    ('wh_addstock','true'), ('wh_reverse','true'),
    ('acc_level','company'), ('acc_quotes', current_setting('pg3.tot_quotes')), ('acc_project','1'), ('acc_li_cost','true'),
    ('acc_sites', current_setting('pg3.tot_sites')), ('acc_invoice','1'), ('acc_contract','1'), ('acc_sched','false'),
    ('acc_addstock','false'), ('acc_reverse','false')) t(a, b) LOOP
    got := current_setting('pg3.' || k, true); n := n + 1;
    IF got IS DISTINCT FROM want THEN fails := fails || k || ' got ' || coalesce(got,'?') || ' want ' || want || '; '; END IF;
  END LOOP;
  RAISE EXCEPTION 'PG3 STEP 3 CHECK (rolled back): % checks; matrix %; audit %; FAILS: %', n,
    (SELECT count(*) FROM public.role_permission_matrix), (SELECT count(*) FROM public.permission_audit),
    CASE WHEN fails = '' THEN 'none' ELSE fails END;
END $res$;
ROLLBACK;
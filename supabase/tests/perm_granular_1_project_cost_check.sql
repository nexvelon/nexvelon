-- PERM-GRANULAR-1 (1d) — proof that project costs are gated in the database (migrations
-- 0152 + 0153: viewCost = Admin, Accountant; editCost = Admin; both per role / person). Run against the live database: it opens a transaction, adds fixtures (a project,
-- job, cost center, line item cost 40 / price 100, tech rate 50, labour 8 h = 400, one
-- margin snapshot), runs every check as seven people, and ends with RAISE EXCEPTION
-- carrying the result, so everything rolls back. Every write probe is undone on the spot.
--
--   wh      Warehouse                          — sees no cost, changes none
--   pm      ProjectManager                     — sees no cost by default (Jay, 0153)
--   acc     Accountant                         — sees cost, changes none
--   pmplus  ProjectManager + viewCost          — per-person grant: reads cost, still can't change it
--   accdeny Accountant − viewCost (denied)     — per-person deny: sees none, so changes none
--   pmfull  ProjectManager + viewCost+editCost — both switches granted: reads and changes
--   admin   Admin                              — everything
-- Everyone (Admin too) is refused the cost COLUMNS directly; the gated functions are
-- the only way to read them. Expected: "… checks; FAILS: none".
BEGIN;
--@@MIGRATION@@
CREATE FUNCTION public.pg2_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('pg2.' || k, coalesce(v, 'none'), true); EXCEPTION WHEN others THEN PERFORM set_config('pg2.' || k, 'ERROR', true); END $f$;
-- A write probe that is always undone: the inner block raises after the write, which
-- rolls the subtransaction back.
CREATE FUNCTION public.pg2_w(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE n int; r text; BEGIN
  BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT;
    r := CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END;
    RAISE SQLSTATE 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; WHEN others THEN r := 'blocked'; END;
  -- set after the block: a setting made inside the rolled-back block is rolled back too
  PERFORM set_config('pg2.' || k, r, true);
END $f$;
GRANT EXECUTE ON FUNCTION public.pg2_q(text, text), public.pg2_w(text, text) TO authenticated;
SELECT set_config('pg2.c', (SELECT id::text FROM public.clients WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg2.s', (SELECT id::text FROM public.sites WHERE deleted_at IS NULL AND client_id = current_setting('pg2.c')::uuid ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg2.admin', (SELECT id FROM public.profiles WHERE role='Admin' AND status='Active' ORDER BY created_at LIMIT 1)::text, true);
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES
  ('f7200000-0000-4000-8000-000000000001', 'pg2-wh@example.invalid', 'authenticated', 'authenticated', '{"role":"Warehouse","first_name":"WH","last_name":"Test"}', now(), now()),
  ('f7200000-0000-4000-8000-000000000002', 'pg2-pm@example.invalid', 'authenticated', 'authenticated', '{"role":"ProjectManager","first_name":"PM","last_name":"Test"}', now(), now()),
  ('f7200000-0000-4000-8000-000000000003', 'pg2-acc@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"Acc","last_name":"Test"}', now(), now()),
  ('f7200000-0000-4000-8000-000000000004', 'pg2-pmplus@example.invalid', 'authenticated', 'authenticated', '{"role":"ProjectManager","first_name":"PM2","last_name":"Test"}', now(), now()),
  ('f7200000-0000-4000-8000-000000000005', 'pg2-accdeny@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"Acc2","last_name":"Test"}', now(), now()),
  ('f7200000-0000-4000-8000-000000000006', 'pg2-pmfull@example.invalid', 'authenticated', 'authenticated', '{"role":"ProjectManager","first_name":"PM3","last_name":"Test"}', now(), now());
UPDATE public.profiles p SET status = 'Active', role = v.r FROM (VALUES
  ('f7200000-0000-4000-8000-000000000001'::uuid, 'Warehouse'), ('f7200000-0000-4000-8000-000000000002'::uuid, 'ProjectManager'),
  ('f7200000-0000-4000-8000-000000000003'::uuid, 'Accountant'), ('f7200000-0000-4000-8000-000000000004'::uuid, 'ProjectManager'),
  ('f7200000-0000-4000-8000-000000000005'::uuid, 'Accountant'), ('f7200000-0000-4000-8000-000000000006'::uuid, 'ProjectManager')) v(id, r) WHERE p.id = v.id;
-- Company-wide for all five, so scope never hides the fixture; the per-person switches.
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason)
SELECT u, 'records', 'viewCompany', 'granted', 'PG2 check' FROM unnest(ARRAY[
  'f7200000-0000-4000-8000-000000000001','f7200000-0000-4000-8000-000000000002','f7200000-0000-4000-8000-000000000003',
  'f7200000-0000-4000-8000-000000000004','f7200000-0000-4000-8000-000000000005','f7200000-0000-4000-8000-000000000006']::uuid[]) u;
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) VALUES
  ('f7200000-0000-4000-8000-000000000004', 'projects', 'viewCost', 'granted', 'PG2 check'),
  ('f7200000-0000-4000-8000-000000000005', 'projects', 'viewCost', 'denied', 'PG2 check'),
  ('f7200000-0000-4000-8000-000000000006', 'projects', 'viewCost', 'granted', 'PG2 check'),
  ('f7200000-0000-4000-8000-000000000006', 'projects', 'editCost', 'granted', 'PG2 check');
INSERT INTO public.projects (id, project_number, opco, client_id, site_id, created_by) VALUES ('f7230000-0000-4000-8000-000000000001', 'PG2-P-1', 'guardian', current_setting('pg2.c')::uuid, current_setting('pg2.s')::uuid, current_setting('pg2.admin')::uuid);
INSERT INTO public.project_jobs (id, project_id, job_type, title) VALUES ('f7230000-0000-4000-8000-000000000002', 'f7230000-0000-4000-8000-000000000001', 'main_job', 'PG2 job');
INSERT INTO public.project_cost_centers (id, project_id, job_id, cc_number, name) VALUES ('f7230000-0000-4000-8000-000000000003', 'f7230000-0000-4000-8000-000000000001', 'f7230000-0000-4000-8000-000000000002', 'PG2-CC-1', 'PG2 CC');
INSERT INTO public.job_line_items (id, job_id, cost_center_id, line_kind, description, quantity, unit_cost, unit_price, quoted_unit_cost) VALUES ('f7230000-0000-4000-8000-000000000004', 'f7230000-0000-4000-8000-000000000002', 'f7230000-0000-4000-8000-000000000003', 'part', 'PG2 part', 1, 40, 100, 40);
INSERT INTO public.techs (id, name, default_cost_rate) VALUES ('f7230000-0000-4000-8000-000000000005', 'PG2 tech', 50);
INSERT INTO public.labour_entries (id, cost_center_id, tech_id, tech_name, hours, cost_rate, amount) VALUES ('f7230000-0000-4000-8000-000000000006', 'f7230000-0000-4000-8000-000000000003', 'f7230000-0000-4000-8000-000000000005', 'PG2 tech', 8, 50, 400);
INSERT INTO public.margin_snapshots (project_id, contract, actual_cost) VALUES ('f7230000-0000-4000-8000-000000000001', 100, 40);

CREATE FUNCTION public.pg2_probe(p text) RETURNS void LANGUAGE plpgsql AS $pf$ BEGIN
  PERFORM public.pg2_q(p || '_li_price', $q$SELECT (unit_price = 100)::text FROM public.job_line_items WHERE id = 'f7230000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg2_q(p || '_li_cost_col', $q$SELECT unit_cost::text FROM public.job_line_items WHERE id = 'f7230000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg2_q(p || '_li_quoted_col', $q$SELECT quoted_unit_cost::text FROM public.job_line_items WHERE id = 'f7230000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg2_q(p || '_li_star', $q$SELECT count(*)::text FROM (SELECT * FROM public.job_line_items) x$q$);
  PERFORM public.pg2_q(p || '_li_rpc', $q$SELECT (unit_cost = 40 AND quoted_unit_cost = 40)::text FROM public.nx_line_item_costs(ARRAY['f7230000-0000-4000-8000-000000000004'::uuid])$q$);
  PERFORM public.pg2_q(p || '_lab_hours', $q$SELECT (hours = 8)::text FROM public.labour_entries WHERE id = 'f7230000-0000-4000-8000-000000000006'$q$);
  PERFORM public.pg2_q(p || '_lab_cost_col', $q$SELECT amount::text FROM public.labour_entries WHERE id = 'f7230000-0000-4000-8000-000000000006'$q$);
  PERFORM public.pg2_q(p || '_lab_rpc', $q$SELECT (amount = 400 AND cost_rate = 50)::text FROM public.nx_labour_costs(ARRAY['f7230000-0000-4000-8000-000000000006'::uuid])$q$);
  PERFORM public.pg2_q(p || '_tech_name', $q$SELECT name FROM public.techs WHERE id = 'f7230000-0000-4000-8000-000000000005'$q$);
  PERFORM public.pg2_q(p || '_tech_rate_col', $q$SELECT default_cost_rate::text FROM public.techs WHERE id = 'f7230000-0000-4000-8000-000000000005'$q$);
  PERFORM public.pg2_q(p || '_tech_rpc', $q$SELECT (default_cost_rate = 50)::text FROM public.nx_tech_cost_rates(ARRAY['f7230000-0000-4000-8000-000000000005'::uuid])$q$);
  PERFORM public.pg2_q(p || '_snap', $q$SELECT count(*)::text FROM public.margin_snapshots WHERE project_id = 'f7230000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg2_w(p || '_w_li_price', $q$UPDATE public.job_line_items SET unit_price = 101 WHERE id = 'f7230000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg2_w(p || '_w_li_cost', $q$UPDATE public.job_line_items SET unit_cost = 41 WHERE id = 'f7230000-0000-4000-8000-000000000004'$q$);
  PERFORM public.pg2_w(p || '_w_li_new_free', $q$INSERT INTO public.job_line_items (job_id, line_kind, description, quantity, unit_price) VALUES ('f7230000-0000-4000-8000-000000000002', 'part', 'PG2 new', 1, 10)$q$);
  PERFORM public.pg2_w(p || '_w_li_new_cost', $q$INSERT INTO public.job_line_items (job_id, line_kind, description, quantity, unit_cost, unit_price) VALUES ('f7230000-0000-4000-8000-000000000002', 'part', 'PG2 new', 1, 5, 10)$q$);
  PERFORM public.pg2_w(p || '_w_lab_new', $q$INSERT INTO public.labour_entries (cost_center_id, tech_name, hours, cost_rate, amount) VALUES ('f7230000-0000-4000-8000-000000000003', 'PG2 tech', 1, 1, 1)$q$);
  PERFORM public.pg2_w(p || '_w_lab_del', $q$DELETE FROM public.labour_entries WHERE id = 'f7230000-0000-4000-8000-000000000006'$q$);
  PERFORM public.pg2_w(p || '_w_snap_new', $q$INSERT INTO public.margin_snapshots (project_id) VALUES ('f7230000-0000-4000-8000-000000000001')$q$);
  PERFORM public.pg2_w(p || '_w_tech', $q$UPDATE public.techs SET name = 'PG2 renamed' WHERE id = 'f7230000-0000-4000-8000-000000000005'$q$);
END $pf$;
GRANT EXECUTE ON FUNCTION public.pg2_probe(text) TO authenticated;

CREATE FUNCTION public.pg2_as(p text, u text) RETURNS void LANGUAGE plpgsql AS $sc$ BEGIN
  PERFORM set_config('request.jwt.claim.sub', u, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.pg2_probe(p);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claims', '{}', true);
END $sc$;
SELECT public.pg2_as('wh', 'f7200000-0000-4000-8000-000000000001');
SELECT public.pg2_as('pm', 'f7200000-0000-4000-8000-000000000002');
SELECT public.pg2_as('acc', 'f7200000-0000-4000-8000-000000000003');
SELECT public.pg2_as('pmplus', 'f7200000-0000-4000-8000-000000000004');
SELECT public.pg2_as('accdeny', 'f7200000-0000-4000-8000-000000000005');
SELECT public.pg2_as('pmfull', 'f7200000-0000-4000-8000-000000000006');
SELECT public.pg2_as('admin', current_setting('pg2.admin'));

DO $res$
DECLARE who text; sees boolean; edits boolean; snap_ok boolean; adm boolean; k text; want text; got text; n int := 0; fails text := '';
BEGIN
  FOR who, sees, edits, adm IN SELECT * FROM (VALUES
      ('wh', false, false, false), ('pm', false, false, false), ('acc', true, false, false),
      ('pmplus', true, false, false), ('accdeny', false, false, false), ('pmfull', true, true, false),
      ('admin', true, true, true)) v(a, b, c, d) LOOP
    FOR k, want IN SELECT * FROM (VALUES
        ('li_price', 'true'), ('li_cost_col', 'ERROR'), ('li_quoted_col', 'ERROR'), ('li_star', 'ERROR'),
        ('li_rpc', CASE WHEN sees THEN 'true' ELSE 'none' END),
        ('lab_hours', 'true'), ('lab_cost_col', 'ERROR'),
        ('lab_rpc', CASE WHEN sees THEN 'true' ELSE 'none' END),
        ('tech_name', 'PG2 tech'), ('tech_rate_col', 'ERROR'),
        ('tech_rpc', CASE WHEN sees THEN 'true' ELSE 'none' END),
        ('snap', CASE WHEN sees THEN '1' ELSE '0' END),
        ('w_li_price', 'allowed'),
        ('w_li_cost', CASE WHEN edits THEN 'allowed' ELSE 'blocked' END),
        ('w_li_new_free', 'allowed'),
        ('w_li_new_cost', CASE WHEN edits THEN 'allowed' ELSE 'blocked' END),
        ('w_lab_new', CASE WHEN edits THEN 'allowed' ELSE 'blocked' END),
        ('w_lab_del', CASE WHEN edits THEN 'allowed' ELSE 'no rows' END),
        ('w_snap_new', CASE WHEN edits THEN 'allowed' ELSE 'blocked' END),
        ('w_tech', CASE WHEN adm THEN 'allowed' ELSE 'no rows' END)) t(a, b) LOOP
      got := current_setting('pg2.' || who || '_' || k, true); n := n + 1;
      IF got IS DISTINCT FROM want THEN fails := fails || who || '_' || k || ' got ' || coalesce(got, '?') || ' want ' || want || '; '; END IF;
    END LOOP;
  END LOOP;
  RAISE EXCEPTION 'PG2 PROJECT COST CHECK (rolled back): % checks; FAILS: %', n, CASE WHEN fails = '' THEN 'none' ELSE fails END;
END $res$;
ROLLBACK;

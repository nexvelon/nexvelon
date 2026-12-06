-- PERM-DB-2 — the write side, proven against the live database with each user's OWN
-- credentials (migrations 0160–0162). Opens a transaction, adds fixtures, has six people
-- (Sales Rep, PM, Warehouse, Accountant, a Technician linked to a tech record, Admin) try
-- every direct write, and ends with RAISE EXCEPTION carrying the result, so everything
-- rolls back. Every write probe is also undone on the spot.
-- "allowed" = the write happened; "no rows" = RLS hid the row (UPDATE/DELETE touch
-- nothing); "blocked" = the database refused with an error (INSERT check / no privilege).
-- Expected: "… checks; FAILS: none".
BEGIN;
--@@MIGRATIONS@@
CREATE FUNCTION public.pg5_q(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE v text; BEGIN EXECUTE q INTO v; PERFORM set_config('pg5.' || k, coalesce(v, 'none'), true); EXCEPTION WHEN others THEN PERFORM set_config('pg5.' || k, 'ERROR', true); END $f$;
CREATE FUNCTION public.pg5_w(k text, q text) RETURNS void LANGUAGE plpgsql AS $f$ DECLARE n int; r text; BEGIN
  BEGIN EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT; r := CASE WHEN n > 0 THEN 'allowed' ELSE 'no rows' END; RAISE SQLSTATE 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; WHEN others THEN r := 'blocked'; END;
  PERFORM set_config('pg5.' || k, r, true); END $f$;
GRANT EXECUTE ON FUNCTION public.pg5_q(text, text), public.pg5_w(text, text) TO authenticated;
SELECT set_config('pg5.admin', (SELECT id FROM public.profiles WHERE role='Admin' AND status='Active' ORDER BY created_at LIMIT 1)::text, true);
SELECT set_config('pg5.prod', (SELECT id::text FROM public.inventory_products ORDER BY created_at LIMIT 1), true);
SELECT set_config('pg5.qa', (SELECT id::text FROM public.quote_audit_log ORDER BY created_at LIMIT 1), true);
INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data, created_at, updated_at) VALUES
  ('f7500000-0000-4000-8000-000000000001', 'pg5-rep@example.invalid', 'authenticated', 'authenticated', '{"role":"SalesRep","first_name":"PG5","last_name":"rep"}', now(), now()),
  ('f7500000-0000-4000-8000-000000000002', 'pg5-pm@example.invalid', 'authenticated', 'authenticated', '{"role":"ProjectManager","first_name":"PG5","last_name":"pm"}', now(), now()),
  ('f7500000-0000-4000-8000-000000000003', 'pg5-wh@example.invalid', 'authenticated', 'authenticated', '{"role":"Warehouse","first_name":"PG5","last_name":"wh"}', now(), now()),
  ('f7500000-0000-4000-8000-000000000004', 'pg5-acc@example.invalid', 'authenticated', 'authenticated', '{"role":"Accountant","first_name":"PG5","last_name":"acc"}', now(), now()),
  ('f7500000-0000-4000-8000-000000000005', 'pg5-tech@example.invalid', 'authenticated', 'authenticated', '{"role":"Technician","first_name":"PG5","last_name":"tech"}', now(), now()),
  ('f7500000-0000-4000-8000-000000000006', 'pg5-co@nexvelonglobal.com', 'authenticated', 'authenticated', '{"role":"Technician","first_name":"PG5","last_name":"co"}', now(), now());
UPDATE public.profiles p SET status = 'Active', role = v.r FROM (VALUES ('f7500000-0000-4000-8000-000000000001'::uuid, 'SalesRep'), ('f7500000-0000-4000-8000-000000000002'::uuid, 'ProjectManager'), ('f7500000-0000-4000-8000-000000000003'::uuid, 'Warehouse'), ('f7500000-0000-4000-8000-000000000004'::uuid, 'Accountant'), ('f7500000-0000-4000-8000-000000000005'::uuid, 'Technician'), ('f7500000-0000-4000-8000-000000000006'::uuid, 'Technician')) v(id, r) WHERE p.id = v.id;
INSERT INTO public.user_permission_overrides (user_id, resource, action, state, reason) SELECT u, 'records', 'viewCompany', 'granted', 'PG5 check' FROM unnest(ARRAY['f7500000-0000-4000-8000-000000000001','f7500000-0000-4000-8000-000000000002','f7500000-0000-4000-8000-000000000003','f7500000-0000-4000-8000-000000000004','f7500000-0000-4000-8000-000000000005','f7500000-0000-4000-8000-000000000006']::uuid[]) u;
INSERT INTO public.vendors (id, name) VALUES ('f7550000-0000-4000-8000-000000000001', 'PG5 vendor');
INSERT INTO public.purchase_orders (id, po_number, vendor_id, created_by) VALUES ('f7550000-0000-4000-8000-000000000002', 'PG5-PO-1', 'f7550000-0000-4000-8000-000000000001', current_setting('pg5.admin')::uuid);
INSERT INTO public.purchase_order_lines (id, purchase_order_id, quantity, unit_cost) VALUES ('f7550000-0000-4000-8000-000000000003', 'f7550000-0000-4000-8000-000000000002', 1, 5);
INSERT INTO public.vendor_bills (id, vendor_id, bill_number, bill_date) VALUES ('f7550000-0000-4000-8000-000000000004', 'f7550000-0000-4000-8000-000000000001', 'PG5-B-1', '2027-01-01');
INSERT INTO public.techs (id, name, profile_id) VALUES ('f7550000-0000-4000-8000-000000000005', 'PG5 tech', 'f7500000-0000-4000-8000-000000000005');
INSERT INTO public.tech_absences (id, tech_id, absence_type, starts_at, ends_at, reason) VALUES ('f7550000-0000-4000-8000-000000000006', 'f7550000-0000-4000-8000-000000000005', 'sick', '2027-01-01', '2027-01-02', 'pg5 private');
INSERT INTO public.tech_certifications (id, tech_id, cert_type, reference_number) VALUES ('f7550000-0000-4000-8000-000000000007', 'f7550000-0000-4000-8000-000000000005', 'other', 'LIC-PG5');
INSERT INTO public.saved_reports (id, name, report_key, owner_id, created_by) VALUES ('f7550000-0000-4000-8000-000000000008', 'PG5 report', 'inventory-valuation', 'f7500000-0000-4000-8000-000000000001', 'f7500000-0000-4000-8000-000000000001');
INSERT INTO public.report_schedules (id, saved_report_id, cadence, day_of_month, start_date) VALUES ('f7550000-0000-4000-8000-000000000009', 'f7550000-0000-4000-8000-000000000008', 'monthly', 1, '2027-01-01');
INSERT INTO public.settings_audit_log (id, setting_key, after_text, action_type) VALUES ('f7550000-0000-4000-8000-00000000000a', 'pg5', 'x', 'edit');
INSERT INTO public.stock_movements (id, product_id) VALUES ('f7550000-0000-4000-8000-00000000000b', current_setting('pg5.prod')::uuid);
CREATE FUNCTION public.pg5_probe(p text) RETURNS void LANGUAGE plpgsql AS $pf$ BEGIN
  PERFORM public.pg5_w(p || '_upd_app_settings', $q$UPDATE public.app_settings SET key = key$q$);
  PERFORM public.pg5_w(p || '_upd_company_settings', $q$UPDATE public.company_settings SET key = key$q$);
  PERFORM public.pg5_w(p || '_upd_categories', $q$UPDATE public.inventory_categories SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_classifications', $q$UPDATE public.line_item_classifications SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_margin_tiers', $q$UPDATE public.margin_tiers SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_stock_locations', $q$UPDATE public.stock_locations SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_device_types', $q$UPDATE public.device_types SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_cost_codes', $q$UPDATE public.cost_codes SET id = id$q$);
  PERFORM public.pg5_w(p || '_upd_products', $q$UPDATE public.inventory_products SET id = id$q$);
  PERFORM public.pg5_w(p || '_ins_manufacturer', $q$INSERT INTO public.manufacturers (name) VALUES ('PG5 maker ' || gen_random_uuid())$q$);
  PERFORM public.pg5_w(p || '_ins_vendor', $q$INSERT INTO public.vendors (name) VALUES ('PG5 vendor ' || gen_random_uuid())$q$);
  PERFORM public.pg5_w(p || '_upd_vendor', $q$UPDATE public.vendors SET id = id WHERE id = 'f7550000-0000-4000-8000-000000000001'$q$);
  PERFORM public.pg5_w(p || '_ins_sub', $q$INSERT INTO public.subcontractors (name) VALUES ('PG5 sub ' || gen_random_uuid())$q$);
  PERFORM public.pg5_w(p || '_upd_po_line', $q$UPDATE public.purchase_order_lines SET quantity = quantity WHERE id = 'f7550000-0000-4000-8000-000000000003'$q$);
  PERFORM public.pg5_w(p || '_ins_bill_pay', $q$INSERT INTO public.bill_payments (bill_id, amount, method, paid_at) VALUES ('f7550000-0000-4000-8000-000000000004', 1, 'cheque', '2027-01-01')$q$);
  PERFORM public.pg5_w(p || '_upd_absence', $q$UPDATE public.tech_absences SET id = id WHERE id = 'f7550000-0000-4000-8000-000000000006'$q$);
  PERFORM public.pg5_w(p || '_upd_report', $q$UPDATE public.saved_reports SET id = id WHERE id = 'f7550000-0000-4000-8000-000000000008'$q$);
  PERFORM public.pg5_w(p || '_ins_recip_company', $q$INSERT INTO public.report_schedule_recipients (schedule_id, user_id) VALUES ('f7550000-0000-4000-8000-000000000009', 'f7500000-0000-4000-8000-000000000006')$q$);
  PERFORM public.pg5_w(p || '_ins_recip_outside', $q$INSERT INTO public.report_schedule_recipients (schedule_id, user_id) VALUES ('f7550000-0000-4000-8000-000000000009', 'f7500000-0000-4000-8000-000000000002')$q$);
  PERFORM public.pg5_w(p || '_ins_run', $q$INSERT INTO public.report_runs (saved_report_id, run_date, trigger) VALUES ('f7550000-0000-4000-8000-000000000008', '2027-01-01', 'manual')$q$);
  PERFORM public.pg5_w(p || '_del_quote_audit', $q$DELETE FROM public.quote_audit_log WHERE id = current_setting('pg5.qa')::uuid$q$);
  PERFORM public.pg5_w(p || '_ins_settings_audit', $q$INSERT INTO public.settings_audit_log (setting_key, after_text, action_type) VALUES ('pg5', 'x', 'edit')$q$);
  PERFORM public.pg5_w(p || '_del_settings_audit', $q$DELETE FROM public.settings_audit_log WHERE id = 'f7550000-0000-4000-8000-00000000000a'$q$);
  PERFORM public.pg5_w(p || '_ins_movement', $q$INSERT INTO public.stock_movements (product_id) VALUES (current_setting('pg5.prod')::uuid)$q$);
  PERFORM public.pg5_w(p || '_del_movement', $q$DELETE FROM public.stock_movements WHERE id = 'f7550000-0000-4000-8000-00000000000b'$q$);
  PERFORM public.pg5_w(p || '_ins_perm_audit', $q$INSERT INTO public.permission_audit (change_type, reason) VALUES ('role_baseline_grant', 'pg5 forged')$q$);
  PERFORM public.pg5_w(p || '_ins_audit_deletion', $q$INSERT INTO public.audit_deletions (audit_table, scope, row_count, rows, reason, actor_id) VALUES ('stock_movements', 'x', 0, '[]', 'forged', auth.uid())$q$);
  PERFORM public.pg5_q(p || '_sel_absence', $q$SELECT count(*)::text FROM public.tech_absences WHERE id = 'f7550000-0000-4000-8000-000000000006'$q$);
  PERFORM public.pg5_q(p || '_sel_cert', $q$SELECT count(*)::text FROM public.tech_certifications WHERE id = 'f7550000-0000-4000-8000-000000000007'$q$);
END $pf$;
GRANT EXECUTE ON FUNCTION public.pg5_probe(text) TO authenticated;
CREATE FUNCTION public.pg5_as(p text, u text) RETURNS void LANGUAGE plpgsql AS $sc$ BEGIN
  PERFORM set_config('request.jwt.claim.sub', u, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated; PERFORM public.pg5_probe(p); RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claims', '{}', true);
END $sc$;
SELECT public.pg5_as('rep', 'f7500000-0000-4000-8000-000000000001');
SELECT public.pg5_as('pm', 'f7500000-0000-4000-8000-000000000002');
SELECT public.pg5_as('wh', 'f7500000-0000-4000-8000-000000000003');
SELECT public.pg5_as('acc', 'f7500000-0000-4000-8000-000000000004');
SELECT public.pg5_as('tech', 'f7500000-0000-4000-8000-000000000005');
SELECT public.pg5_as('admin', current_setting('pg5.admin'));
DO $res$ DECLARE k text; w text; g text; n int := 0; f text := ''; BEGIN
  FOR k, w IN SELECT * FROM (VALUES ('rep_upd_app_settings','no rows'), ('rep_upd_company_settings','no rows'), ('rep_upd_categories','no rows'), ('rep_upd_classifications','no rows'), ('rep_upd_margin_tiers','no rows'), ('rep_upd_stock_locations','no rows'), ('rep_upd_device_types','no rows'), ('rep_upd_cost_codes','no rows'), ('rep_upd_products','no rows'), ('rep_ins_manufacturer','blocked'), ('rep_ins_vendor','blocked'), ('rep_upd_vendor','no rows'), ('rep_ins_sub','blocked'), ('rep_upd_po_line','no rows'), ('rep_ins_bill_pay','blocked'), ('rep_upd_absence','no rows'), ('rep_upd_report','allowed'), ('rep_ins_recip_company','allowed'), ('rep_ins_recip_outside','blocked'), ('rep_ins_run','blocked'), ('rep_del_quote_audit','blocked'), ('rep_ins_settings_audit','blocked'), ('rep_del_settings_audit','blocked'), ('rep_ins_movement','blocked'), ('rep_del_movement','blocked'), ('rep_ins_perm_audit','blocked'), ('rep_ins_audit_deletion','blocked'), ('rep_sel_absence','0'), ('rep_sel_cert','0'), ('pm_upd_app_settings','no rows'), ('pm_upd_company_settings','no rows'), ('pm_upd_categories','no rows'), ('pm_upd_classifications','no rows'), ('pm_upd_margin_tiers','no rows'), ('pm_upd_stock_locations','no rows'), ('pm_upd_device_types','no rows'), ('pm_upd_cost_codes','no rows'), ('pm_upd_products','allowed'), ('pm_ins_manufacturer','blocked'), ('pm_ins_vendor','blocked'), ('pm_upd_vendor','allowed'), ('pm_ins_sub','allowed'), ('pm_upd_po_line','allowed'), ('pm_ins_bill_pay','blocked'), ('pm_upd_absence','allowed'), ('pm_upd_report','no rows'), ('pm_ins_recip_company','blocked'), ('pm_ins_recip_outside','blocked'), ('pm_ins_run','blocked'), ('pm_del_quote_audit','blocked'), ('pm_ins_settings_audit','blocked'), ('pm_del_settings_audit','blocked'), ('pm_ins_movement','allowed'), ('pm_del_movement','blocked'), ('pm_ins_perm_audit','blocked'), ('pm_ins_audit_deletion','blocked'), ('pm_sel_absence','1'), ('pm_sel_cert','1'), ('wh_upd_app_settings','no rows'), ('wh_upd_company_settings','no rows'), ('wh_upd_categories','no rows'), ('wh_upd_classifications','no rows'), ('wh_upd_margin_tiers','no rows'), ('wh_upd_stock_locations','no rows'), ('wh_upd_device_types','no rows'), ('wh_upd_cost_codes','no rows'), ('wh_upd_products','allowed'), ('wh_ins_manufacturer','blocked'), ('wh_ins_vendor','allowed'), ('wh_upd_vendor','allowed'), ('wh_ins_sub','blocked'), ('wh_upd_po_line','allowed'), ('wh_ins_bill_pay','blocked'), ('wh_upd_absence','no rows'), ('wh_upd_report','no rows'), ('wh_ins_recip_company','blocked'), ('wh_ins_recip_outside','blocked'), ('wh_ins_run','blocked'), ('wh_del_quote_audit','blocked'), ('wh_ins_settings_audit','blocked'), ('wh_del_settings_audit','blocked'), ('wh_ins_movement','allowed'), ('wh_del_movement','blocked'), ('wh_ins_perm_audit','blocked'), ('wh_ins_audit_deletion','blocked'), ('wh_sel_absence','0'), ('wh_sel_cert','0'), ('acc_upd_app_settings','no rows'), ('acc_upd_company_settings','no rows'), ('acc_upd_categories','no rows'), ('acc_upd_classifications','no rows'), ('acc_upd_margin_tiers','no rows'), ('acc_upd_stock_locations','no rows'), ('acc_upd_device_types','no rows'), ('acc_upd_cost_codes','allowed'), ('acc_upd_products','no rows'), ('acc_ins_manufacturer','blocked'), ('acc_ins_vendor','blocked'), ('acc_upd_vendor','no rows'), ('acc_ins_sub','blocked'), ('acc_upd_po_line','no rows'), ('acc_ins_bill_pay','allowed'), ('acc_upd_absence','no rows'), ('acc_upd_report','no rows'), ('acc_ins_recip_company','blocked'), ('acc_ins_recip_outside','blocked'), ('acc_ins_run','blocked'), ('acc_del_quote_audit','blocked'), ('acc_ins_settings_audit','blocked'), ('acc_del_settings_audit','blocked'), ('acc_ins_movement','blocked'), ('acc_del_movement','blocked'), ('acc_ins_perm_audit','blocked'), ('acc_ins_audit_deletion','blocked'), ('acc_sel_absence','0'), ('acc_sel_cert','0'), ('tech_upd_app_settings','no rows'), ('tech_upd_company_settings','no rows'), ('tech_upd_categories','no rows'), ('tech_upd_classifications','no rows'), ('tech_upd_margin_tiers','no rows'), ('tech_upd_stock_locations','no rows'), ('tech_upd_device_types','no rows'), ('tech_upd_cost_codes','no rows'), ('tech_upd_products','no rows'), ('tech_ins_manufacturer','blocked'), ('tech_ins_vendor','blocked'), ('tech_upd_vendor','no rows'), ('tech_ins_sub','blocked'), ('tech_upd_po_line','no rows'), ('tech_ins_bill_pay','blocked'), ('tech_upd_absence','no rows'), ('tech_upd_report','no rows'), ('tech_ins_recip_company','blocked'), ('tech_ins_recip_outside','blocked'), ('tech_ins_run','blocked'), ('tech_del_quote_audit','blocked'), ('tech_ins_settings_audit','blocked'), ('tech_del_settings_audit','blocked'), ('tech_ins_movement','blocked'), ('tech_del_movement','blocked'), ('tech_ins_perm_audit','blocked'), ('tech_ins_audit_deletion','blocked'), ('tech_sel_absence','1'), ('tech_sel_cert','1'), ('admin_upd_app_settings','allowed'), ('admin_upd_company_settings','allowed'), ('admin_upd_categories','allowed'), ('admin_upd_classifications','allowed'), ('admin_upd_margin_tiers','allowed'), ('admin_upd_stock_locations','allowed'), ('admin_upd_device_types','no rows'), ('admin_upd_cost_codes','allowed'), ('admin_upd_products','allowed'), ('admin_ins_manufacturer','allowed'), ('admin_ins_vendor','allowed'), ('admin_upd_vendor','allowed'), ('admin_ins_sub','allowed'), ('admin_upd_po_line','allowed'), ('admin_ins_bill_pay','allowed'), ('admin_upd_absence','allowed'), ('admin_upd_report','allowed'), ('admin_ins_recip_company','allowed'), ('admin_ins_recip_outside','allowed'), ('admin_ins_run','blocked'), ('admin_del_quote_audit','blocked'), ('admin_ins_settings_audit','allowed'), ('admin_del_settings_audit','blocked'), ('admin_ins_movement','allowed'), ('admin_del_movement','blocked'), ('admin_ins_perm_audit','allowed'), ('admin_ins_audit_deletion','blocked'), ('admin_sel_absence','1'), ('admin_sel_cert','1')) t(a, b) LOOP
    g := current_setting('pg5.' || k, true); n := n + 1;
    IF g IS DISTINCT FROM w THEN f := f || k || ' got ' || coalesce(g, '?') || ' want ' || w || '; '; END IF;
  END LOOP;
  RAISE EXCEPTION 'PG5 PERM-DB-2 WRITE CHECK (rolled back): % checks; FAILS: %', n, CASE WHEN f = '' THEN 'none' ELSE f END;
END $res$;
ROLLBACK;

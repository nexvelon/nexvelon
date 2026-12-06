// PERM-DB-2 — the write side (migrations 0160–0162). The behaviour is proven against the
// live database with each user's own credentials by supabase/tests/perm_db_2_write_check.sql
// (174 checks, six people). This file keeps the migrations and the app in step with it.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const m160 = read("supabase/migrations/0160_perm_db2_write_policies.sql");
const m161 = read("supabase/migrations/0161_tech_personal_records.sql");
const m162 = read("supabase/migrations/0162_audit_deletions.sql");

// The 36 unconditional write policies found in Step 1 (docs/PERM_DB_2_STEP1.md).
const DROPPED = [
  "app_settings_write_authenticated", "bill_payments_all_authenticated", "company_settings_write_authenticated",
  "cost_codes_all_authenticated", "device_types_all_authenticated", "inventory_categories_write_authenticated",
  "inventory_count_lines_all_authenticated", "inventory_count_sessions_all_authenticated",
  "inventory_products_write_authenticated", "inventory_stock_write_authenticated", "inventory_vocab_write_authenticated",
  '"Authenticated users can write line_item_classifications"', "manufacturers_write_authenticated",
  '"Authenticated users can write margin_tiers"', "permission_audit_insert_authenticated",
  '"authenticated users manage pickup_slip_lines"', '"authenticated users manage pickup_slips"',
  "purchase_order_lines_write_authenticated", "quote_audit_log_delete_authenticated", "report_deliveries_all_authenticated",
  "report_runs_all_authenticated", "report_schedule_recipients_all_authenticated", "report_schedules_all_authenticated",
  "saved_reports_all_authenticated", "schedule_baseline_tasks_all_authenticated", "settings_audit_log_delete_authenticated",
  "settings_audit_log_insert_authenticated", "stock_locations_write_authenticated", "stock_movements_delete_authenticated",
  "stock_movements_insert_authenticated", "subcontractor_compliance_docs_all_authenticated", "subcontractors_all_authenticated",
  "tech_absences_all_authenticated", "tech_certifications_all_authenticated", "tech_working_hours_all_authenticated",
  "vendors_write_authenticated",
];

describe("0160 — every unconditional write rule is gone", () => {
  it("drops all 36", () => {
    expect(DROPPED).toHaveLength(36);
    for (const p of DROPPED) expect(m160, p).toContain(`DROP POLICY IF EXISTS ${p} ON public.`);
  });

  it("creates no new unconditional write rule (only explicit SELECT … USING (true) for unchanged reads)", () => {
    const writes = [...m160.matchAll(/CREATE POLICY \w+ ON public\.\w+ FOR (INSERT|UPDATE|DELETE|ALL)[^;]*;/g)].map((x) => x[0]);
    expect(writes.length).toBeGreaterThan(30);
    for (const w of writes) {
      expect(w, w).not.toMatch(/USING \(true\)|WITH CHECK \(true\)/);
    }
  });

  it("asserts its own result", () => {
    expect(m160).toContain("RAISE EXCEPTION 'PERM-DB-2: unconditional write rules remain");
    expect(m160).toContain("RAISE EXCEPTION 'PERM-DB-2: an audit table is still deletable");
  });
});

describe("0160 — children follow their parent", () => {
  it.each([
    ["purchase_order_lines_write", "public.purchase_orders po WHERE po.id = purchase_order_id"],
    ["bill_payments_write", "public.vendor_bills b WHERE b.id = bill_id"],
    ["schedule_baseline_tasks_write", "public.schedule_baselines b WHERE b.id = baseline_id"],
  ])("%s requires the parent row to be visible", (name, parent) => {
    const i = m160.indexOf(`CREATE POLICY ${name} `);
    expect(i).toBeGreaterThan(-1);
    const body = m160.slice(i, m160.indexOf(";", i));
    expect(body.match(new RegExp(parent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))).toHaveLength(2);
  });
});

describe("0160 — audit tables are append-only", () => {
  it("no UPDATE / DELETE for signed-in users; inserts only where the action is allowed", () => {
    expect(m160).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON public.permission_audit, public.quote_audit_log,");
    expect(m160).toMatch(/permission_audit_insert_admin ON public\.permission_audit FOR INSERT TO authenticated\s+WITH CHECK \(public\.is_admin\(\)\)/);
    expect(m160).toMatch(/settings_audit_log_insert ON public\.settings_audit_log FOR INSERT TO authenticated\s+WITH CHECK \(public\.nx_has_perm\('settings', 'manage'\)\)/);
    expect(m160).not.toMatch(/CREATE POLICY \w+ ON public\.(quote_audit_log|settings_audit_log|stock_movements|permission_audit) FOR (UPDATE|DELETE|ALL)/);
  });
});

describe("0160 — report recipients", () => {
  it("only the report's owner or an Admin; an outside-domain account needs Admin", () => {
    const i = m160.indexOf("CREATE POLICY report_schedule_recipients_insert");
    const body = m160.slice(i, m160.indexOf(";", i));
    expect(body).toContain("public.nx_manages_saved_report(s.saved_report_id)");
    expect(body).toContain("(public.is_admin() OR public.nx_is_company_profile(user_id))");
    expect(m160).toContain("LIKE '%@nexvelonglobal.com'");
  });

  it("the app refuses it too, with a clear message", () => {
    const a = read("app/(app)/reports/saved-actions.ts");
    expect(a).toContain("Only an Admin can send reports outside the company");
    expect(a).toContain("!isOnSendingDomain(p.email");
  });
});

describe("0161 — technicians' personal records", () => {
  it("absences and certifications readable by the tech, Admin and scheduling:viewInternal only", () => {
    expect(m161).toContain("SELECT public.nx_has_perm('scheduling', 'viewInternal')");
    expect(m161).toContain("t.profile_id = auth.uid()");
    expect(m161).toMatch(/tech_absences_select ON public\.tech_absences FOR SELECT TO authenticated\s+USING \(public\.nx_sees_tech_records\(tech_id\)\)/);
    expect(m161).toMatch(/tech_certifications_select ON public\.tech_certifications FOR SELECT TO authenticated\s+USING \(public\.nx_sees_tech_records\(tech_id\)\)/);
  });
  it("the switch goes to the scheduler role, audited", () => {
    expect(m161).toContain("WHERE m.resource = 'scheduling' AND m.action = 'edit' AND m.role <> 'Admin'");
    expect(m161).toContain("'role_baseline_grant'");
  });
  it("Admin links a tech to a login in Settings → Techs", () => {
    expect(read("app/(app)/settings/techs-actions.ts")).toContain("export async function setTechLoginAction(");
    expect(read("components/modules/settings/TechsPane.tsx")).toContain("aria-label={`Login account for ${r.name}`}");
  });
});

describe("0162/0163 — Admin deleting audit history is always recorded (no 'no trace')", () => {
  const m163 = read("supabase/migrations/0163_audit_delete_always_recorded.sql");

  it("audit_deletions is Admin-readable, server-written and append-only, reason required", () => {
    expect(m162).toContain("reason       text NOT NULL CHECK (length(btrim(reason)) >= 3)");
    expect(m162).toContain("REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_deletions FROM authenticated;");
    expect(m162).toMatch(/FOR SELECT TO authenticated\s+USING \(public\.is_admin\(\)\)/);
  });

  it("0163: one recorded delete path, service-role only; every other delete refused by trigger", () => {
    expect(m163).toContain("CREATE OR REPLACE FUNCTION public.admin_delete_audit_rows(");
    expect(m163).toMatch(/INSERT INTO public\.audit_deletions[\s\S]*set_config\('nexvelon\.audit_delete_recorded', 'on', true\)[\s\S]*DELETE FROM public\.%I/);
    expect(m163).toContain("FROM PUBLIC, anon, authenticated;");
    expect(m163).toContain("TO service_role;");
    expect(m163).toContain("ARRAY['quote_audit_log', 'settings_audit_log', 'stock_movements']");
    expect(m163).toContain("BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.audit_rows_delete_guard()");
    expect(m163).toContain("BEFORE TRUNCATE ON public.%I");
    expect(m163).toContain("length(btrim(p_reason)) < 3");
  });

  it("0163: the deletion record itself can't be changed or erased, service role included", () => {
    expect(m163).toContain("BEFORE UPDATE OR DELETE ON public.audit_deletions");
    expect(m163).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_deletions FROM service_role;");
  });

  it("0163: deleting a part no longer cascades away its movement history", () => {
    expect(m163).toContain("REFERENCES public.inventory_products(id) ON DELETE RESTRICT");
  });

  it.each([
    ["app/(app)/quotes/actions.ts", "deleteQuoteAuditByIdAction"],
    ["app/(app)/quotes/actions.ts", "deleteAllQuoteAuditForQuoteAction"],
    ["app/(app)/settings/settings-audit-actions.ts", "deleteAuditEntryAction"],
    ["app/(app)/inventory/movement-actions.ts", "deleteMovementByIdAction"],
    ["app/(app)/inventory/movement-actions.ts", "deleteAllMovementsForProductAction"],
  ])("%s → %s requires a reason and deletes only through the recorded path", (file, fn) => {
    const src = read(file);
    const i = src.indexOf(`export async function ${fn}(`);
    const body = src.slice(i, src.indexOf("export async function", i + 10));
    expect(body).toContain("requireAdmin()");
    expect(body).toContain("parseAuditDeleteReason(how)");
    expect(body).toContain("deleteAuditRowsWithRecord(");
    expect(body).not.toMatch(/no_trace|\.delete\(/);
  });

  it("no 'no trace' path is reachable anywhere in the app", () => {
    for (const f of [
      "lib/api/audit-deletions.ts",
      "lib/audit/ask-delete-reason.ts",
      "lib/api/quote-audit.ts",
      "lib/api/settings-audit.ts",
      "lib/api/stock-movements.ts",
      "components/modules/settings/LegalDocAuditLog.tsx",
      "components/modules/quotes/builder/QuoteHistoryPanel.tsx",
      "components/modules/inventory/MovementHistory.tsx",
    ]) {
      expect(read(f)).not.toContain("no_trace");
    }
    // No code deletes history rows directly (the DB would refuse it anyway, 0163).
    for (const f of ["lib/api/quote-audit.ts", "lib/api/settings-audit.ts", "lib/api/stock-movements.ts"]) {
      expect(read(f)).not.toMatch(/from\("(quote_audit_log|settings_audit_log|stock_movements|audit_deletions)"\)\s*\.delete\(/);
    }
  });

  it("parseAuditDeleteReason requires a real reason and accepts nothing else", async () => {
    const { parseAuditDeleteReason } = await import("@/lib/api/audit-deletions");
    expect(parseAuditDeleteReason({ mode: "no_trace" }).ok).toBe(false);
    expect(parseAuditDeleteReason({ reason: "  " }).ok).toBe(false);
    expect(parseAuditDeleteReason({ reason: "ab" }).ok).toBe(false);
    expect(parseAuditDeleteReason({ reason: " cleanup of test data " })).toEqual({ ok: true, reason: "cleanup of test data" });
    expect(parseAuditDeleteReason(undefined).ok).toBe(false);
  });
});

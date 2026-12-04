// SCOPE-2 — own records only. The row-level enforcement is proven against the
// real database by supabase/tests/scope2_ownership_check.sql (165 checks, run in a
// rolled-back transaction). These tests cover the app side:
//   • the level: own only is the default for every non-Admin role (no role but
//     Admin holds records:viewAll), and it's one cell Jay can grant;
//   • the line above every list says why a list is short or empty (§2.8);
//   • the dashboard reads the same level (one setting, not two);
//   • every record type in Table A is either ownership-scoped by 0143 or listed
//     as stopped — a type can't silently be left out.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_ROLES, hasPermission } from "@/lib/permissions";
import { buildGrantedMatrix } from "@/lib/permissions/seed-matrix";
import { scopeBannerText, OWN_ONLY_TEXT, SCOPE_EMPTY_TEXT } from "@/lib/scope/visibility";
import { decideBreadth } from "@/lib/dashboard/breadth";

const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0143_scope2_ownership.sql"), "utf8");

describe("the level", () => {
  it("own only is the default for every non-Admin role", () => {
    for (const role of ALL_ROLES) {
      expect(hasPermission(role, "records", "viewAll"), role).toBe(role === "Admin");
    }
  });

  it("the seeded matrix agrees (what the database reads)", () => {
    const m = buildGrantedMatrix();
    for (const role of ALL_ROLES) {
      expect(m.get(role)?.has("records:viewAll") ?? false, role).toBe(role === "Admin");
    }
  });

  it("no role is handed records:view by the view-everything helper", () => {
    for (const role of ALL_ROLES.filter((r) => r !== "Admin")) {
      expect(hasPermission(role, "records", "view"), role).toBe(false);
    }
  });

  it("the dashboard follows the same level", () => {
    expect(decideBreadth({ userId: "u", role: "SalesRep", status: "Active", canViewAll: false }).kind).toBe("own");
    // breadth-server passes auth.can("records", "viewAll") as canViewAll
    const src = readFileSync(join(process.cwd(), "lib/dashboard/breadth-server.ts"), "utf8");
    expect(src).toContain('auth.can("records", "viewAll")');
  });
});

describe("why a list is short or empty (§2.8)", () => {
  it("own only says so, above every list", () => {
    const t = scopeBannerText({ kind: "sites", siteIds: ["s1", "s2"], ownOnly: true });
    expect(t).toBe(`${OWN_ONLY_TEXT} Showing records you own or created, on the 2 sites assigned to you.`);
    expect(OWN_ONLY_TEXT).toBe("Only your own records are shown.");
  });

  it("all on my sites keeps SCOPE-1's line", () => {
    expect(scopeBannerText({ kind: "sites", siteIds: ["s1"], ownOnly: false })).toBe(
      "Showing records for the 1 site assigned to you."
    );
  });

  it("no sites still says so first", () => {
    expect(scopeBannerText({ kind: "sites", siteIds: [], ownOnly: true })).toBe(SCOPE_EMPTY_TEXT);
  });
});

describe("guard: every Table A type is scoped by ownership, or stopped on purpose", () => {
  // table → how 0143 scopes it (a fragment that must appear in its policy row)
  const OWNED: Record<string, string> = {
    quotes: "owner_id = auth.uid()",
    projects: "pm_user_id = auth.uid() OR created_by = auth.uid()",
    service_contracts: "created_by = auth.uid()",
    invoices: "public.nx_can_see_invoice(id)",
    purchase_orders: "created_by = auth.uid()",
    project_jobs: "public.nx_project_child_visible(project_id, created_by)",
    job_tasks: "public.nx_project_child_visible(project_id, created_by)",
    job_deficiencies: "public.nx_project_child_visible(project_id, created_by)",
    commissioning_runs: "public.nx_project_child_visible(project_id, created_by)",
    devices: "created_by = auth.uid()",
    rmas: "created_by = auth.uid()",
    schedule_jobs: "public.nx_can_see_schedule_job(id)",
  };

  it("each owned type has an ownership predicate in 0143", () => {
    for (const [tbl, frag] of Object.entries(OWNED)) {
      const row = MIGRATION.split("\n").find((l) => l.trim().startsWith(`('${tbl}',`));
      expect(row, tbl).toBeDefined();
      expect(row, tbl).toContain(frag);
    }
  });

  it("commissioning items carry no owner: stopped, kept site-only, and the migration says so", () => {
    const row = MIGRATION.split("\n").find((l) => l.trim().startsWith("('commissioning_items',"));
    expect(row).toContain("nx_commissioning_run_on_my_sites(run_id)");
    expect(MIGRATION).toMatch(/commissioning ITEM\s+— carries neither: STOPPED/);
  });

  it("the invoice, contract and schedule functions read ownership (via nx_sees_all_on_sites)", () => {
    for (const fn of ["nx_can_see_invoice", "nx_can_see_contract", "nx_can_see_schedule_job", "nx_can_see_quote", "nx_can_see_project"]) {
      const body = MIGRATION.slice(MIGRATION.indexOf(`FUNCTION public.${fn}(`));
      expect(body.slice(0, body.indexOf("$$;")), fn).toContain("nx_sees_all_on_sites()");
    }
  });

  it("no owner is backfilled: 0143 adds no column and updates no row", () => {
    expect(MIGRATION).not.toMatch(/ADD COLUMN/i);
    expect(MIGRATION).not.toMatch(/^\s*UPDATE\s/im);
  });

  it("the permission-override hole is closed: writes are Admin-only", () => {
    expect(MIGRATION).toContain(
      "CREATE POLICY user_permission_overrides_admin_write ON public.user_permission_overrides\n  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());"
    );
    expect(MIGRATION).toContain(
      "CREATE POLICY user_grants_admin_write ON public.user_grants\n  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());"
    );
  });
});

// PERM-1 — the seed generator expands the ROLE_PERMISSIONS composition helpers
// (full/viewAll/crud) deterministically into the flat granted-triple list the
// migration seeds. Spot-checks a couple of roles' expected granted sets so the
// generator can't silently mis-expand.

import { describe, it, expect } from "vitest";
import { grantedMatrixRows, buildGrantedMatrix, matrixHasPermission } from "@/lib/permissions/seed-matrix";
import { ROLE_PERMISSIONS } from "@/lib/permissions";

describe("grantedMatrixRows", () => {
  it("produces exactly 325 unique granted triples (8 roles) (deduped; SCOPE-2 +11 records; SCOPE-3 +11 sites, +2 SalesRep; 1d +18 Admin editCost, +1 Accountant projects:viewCost; Step 2 +1 Accountant financials:viewCost, +2 inventory:editCost PM/Warehouse, +1 quotes:editCost PM; 2.4 +5 subcontractors:viewCost, +1 subcontractors:editCost, +2 vendors:manage; Step 3 (0158) +6 sites:view, +3 Warehouse stock tasks, +3 records, −10 Warehouse/Accountant; 0159 +2 Admin stock switches; 0161 +1 PM scheduling:viewInternal)", () => {
    const rows = grantedMatrixRows();
    expect(rows).toHaveLength(342);
    // No duplicate (role,resource,action) — the DB PK requires uniqueness.
    const keys = new Set(rows.map((r) => `${r.role}:${r.resource}:${r.action}`));
    expect(keys.size).toBe(342);
  });

  it("Admin = full() = every APPLICABLE resource × action (218 rows)", () => {
    const admin = grantedMatrixRows().filter((r) => r.role === "Admin");
    // 18 resources × 12 general actions, + the 2 Inventory-only stock switches (0159).
    expect(admin).toHaveLength(18 * 12 + 2);
  });

  it("expands viewAll()/crud() correctly for SalesRep", () => {
    const m = buildGrantedMatrix();
    // viewAll minus users/settings/financials → has projects:view, NOT financials:view
    expect(matrixHasPermission(m, "SalesRep", "projects", "view")).toBe(true);
    expect(matrixHasPermission(m, "SalesRep", "financials", "view")).toBe(false);
    expect(matrixHasPermission(m, "SalesRep", "users", "view")).toBe(false);
    // crud(quotes) → quotes:create + quotes:edit
    expect(matrixHasPermission(m, "SalesRep", "quotes", "create")).toBe(true);
    expect(matrixHasPermission(m, "SalesRep", "quotes", "edit")).toBe(true);
    // but NOT quotes:delete (crud excludes delete)
    expect(matrixHasPermission(m, "SalesRep", "quotes", "delete")).toBe(false);
    // SCOPE-1 — reps edit clients they can see. SCOPE-3 — and add their own
    // clients and sites (two separate cells), but never view a `sites` module.
    expect(matrixHasPermission(m, "SalesRep", "clients", "edit")).toBe(true);
    expect(matrixHasPermission(m, "SalesRep", "clients", "create")).toBe(true);
    expect(matrixHasPermission(m, "SalesRep", "sites", "create")).toBe(true);
    // PERM-GRANULAR-1 Step 3a — Sites split from clients:view; every clients:view holder keeps it.
    expect(matrixHasPermission(m, "SalesRep", "sites", "view")).toBe(true);
    expect(matrixHasPermission(m, "ProjectManager", "clients", "create")).toBe(false);
    expect(matrixHasPermission(m, "ProjectManager", "sites", "create")).toBe(false);
    // SCOPE-1 — quote approval is Admin-only.
    expect(matrixHasPermission(m, "ProjectManager", "quotes", "approve")).toBe(false);
    expect(matrixHasPermission(m, "Admin", "quotes", "approve")).toBe(true);
  });

  it("every generated row corresponds to a real ROLE_PERMISSIONS entry", () => {
    for (const row of grantedMatrixRows()) {
      const granted = ROLE_PERMISSIONS[row.role].some(
        (p) => p.resource === row.resource && p.action === row.action
      );
      expect(granted).toBe(true);
    }
  });
});

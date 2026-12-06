// THE PARITY GATE — redefined at DES-1.
//
// OLD invariant (PERM-1..4): the DB matrix always equalled the static matrix.
// NEW invariant (DES-1, role baselines are now EDITABLE): a FRESH seed —
// generated from ROLE_PERMISSIONS incl. the 8th Warehouse role — equals the
// static matrix for all 8 × 18 × 11 = 1584 triples. This proves the CODE and the
// SEED agree on a fresh install. Admin edits to role_permission_matrix then
// LEGITIMATELY diverge from the static matrix (that's the feature) and are
// audited; role-baseline-edit.test.ts covers that the resolver reflects edits
// while a fresh seed still matches static.
//
// ROLES/RESOURCES/ACTIONS are enumerated INDEPENDENTLY here so this doubles as a
// guard: adding a role/resource/action without re-seeding breaks this test.

import { describe, it, expect } from "vitest";
import { hasPermission, type Action, type Resource } from "@/lib/permissions";
import { dbHasPermission } from "@/lib/permissions/db-matrix";
import { buildGrantedMatrix } from "@/lib/permissions/seed-matrix";
import type { Role } from "@/lib/types";

const ROLES: Role[] = [
  "Admin", "SalesRep", "ProjectManager", "Technician", "Subcontractor", "Accountant", "ViewOnly", "Warehouse",
];
const RESOURCES: Resource[] = [
  "dashboard", "quotes", "projects", "clients", "inventory", "subcontractors",
  "scheduling", "financials", "reports", "users", "settings",
  // NAV-1 (0142) — modules that now have their own permission.
  "devices", "vendors", "purchaseOrders", "rmas", "activity",
  // SCOPE-2 (0143) — the records level (records:viewAll = "all on my sites").
  "records",
  // SCOPE-3 (0145) — sites:create (adding a site), separate from clients:create.
  "sites",
];
const ACTIONS: Action[] = [
  "view", "create", "edit", "delete", "approve", "convert",
  "viewMargin", "viewInternal", "viewCost", "viewAll", "manage",
  // PERM-GRANULAR-1 1d (0152) — may change cost (projects:editCost is the one checked).
  "editCost",
  // PERM-GRANULAR-1 Step 3 addendum (0159) — Inventory-only stock tasks.
  "adjustStock", "reverseReceipt",
];

// The matrix as PERM-2 will resolve it — built from the same seed generator the
// migration's INSERTs came from (so DB rows === this map by construction).
const matrix = buildGrantedMatrix();

describe("2016-triple parity: FRESH seed === static matrix (8 roles)", () => {
  it("enumerates exactly 8 × 18 × 14 = 2016 triples", () => {
    expect(ROLES).toHaveLength(8);
    expect(RESOURCES).toHaveLength(18);
    expect(ACTIONS).toHaveLength(14);
    expect(ROLES.length * RESOURCES.length * ACTIONS.length).toBe(2016);
  });

  it("every (role, resource, action) decision is identical", () => {
    const mismatches: string[] = [];
    let granted = 0;
    for (const role of ROLES) {
      for (const resource of RESOURCES) {
        for (const action of ACTIONS) {
          const staticDecision = hasPermission(role, resource, action);
          const dbDecision = dbHasPermission(matrix, role, resource, action);
          if (staticDecision !== dbDecision) {
            mismatches.push(`${role}/${resource}/${action}: static=${staticDecision} db=${dbDecision}`);
          }
          if (staticDecision) granted += 1;
        }
      }
    }
    expect(mismatches).toEqual([]);
    // The granted count the seed must reproduce exactly (audit 2a). SCOPE-1 (0141)
    // removed SalesRep clients:create and ProjectManager quotes:approve: 206 → 204.
    // NAV-1 (0142) added 80 (five module permissions) and removed SalesRep
    // reports:view + subcontractors:view: 204 → 282. SCOPE-2 (0143) +11 Admin records → 293.
    // SCOPE-3 (0145) +11 Admin sites, +SalesRep clients:create and sites:create → 306.
    // PERM-GRANULAR-1 1d (0152) +18 Admin editCost, Accountant projects:viewCost +
    // projects:editCost, ProjectManager projects:viewCost → 327; corrected by 0153
    // (PM viewCost and Accountant editCost removed) → 325. Step 2 (0154) +Accountant
    // financials:viewCost (split from financials:edit) → 326. Step 2.2 (0155) +PM and
    // Warehouse inventory:editCost (split from inventory:edit/create) → 328. Step 2.3
    // (0156) +PM quotes:editCost (split from quotes:edit) → 329. Step 2.4 (0157) +5
    // subcontractors:viewCost, +PM subcontractors:editCost, +PM/Warehouse vendors:manage → 337.
    // Step 3 (0158) +6 sites:view (split from clients:view), +3 Warehouse stock tasks,
    // −10 Warehouse/Accountant removals (Jay's target); records:* aren't grid cells → 336.
    // Step 3 addendum (0159) +Admin adjustStock / reverseReceipt; Warehouse's
    // inventory:manage + purchaseOrders:delete moved to the named switches → 338.
    // PERM-DB-2 (0161) +PM scheduling:viewInternal ("see technicians' personal records") → 339.
    expect(granted).toBe(339);
  });

  it("the seeded matrix's granted count also equals 339 (PERM-DB-2, 0161)", () => {
    let dbGranted = 0;
    for (const role of ROLES) {
      for (const resource of RESOURCES) {
        for (const action of ACTIONS) {
          if (dbHasPermission(matrix, role, resource, action)) dbGranted += 1;
        }
      }
    }
    expect(dbGranted).toBe(339);
  });
});

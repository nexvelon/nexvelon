// DES-1 — Warehouse is now a first-class matrix role: view-everything (like
// ViewOnly) + manage inventory (create/edit/viewCost), and the server/client
// role mapping agree (the old divergence is fixed).

import { describe, it, expect } from "vitest";
import { hasPermission, roleDefaultKeys, ALL_ROLES } from "@/lib/permissions";
import { adaptDbRole } from "@/lib/permissions/resolve";
import { normalizeDbRole } from "@/lib/auth/normalize-role";

describe("Warehouse baseline", () => {
  it("grants inventory create/edit/viewCost", () => {
    expect(hasPermission("Warehouse", "inventory", "create")).toBe(true);
    expect(hasPermission("Warehouse", "inventory", "edit")).toBe(true);
    expect(hasPermission("Warehouse", "inventory", "viewCost")).toBe(true);
  });

  // PERM-GRANULAR-1 Step 3 — Jay's target: projects yes, quotes no; sites yes, clients no;
  // no invoices / banking / reports / devices; no project money; company-wide.
  it("sees projects, sites, inventory, POs, RMAs, work orders, scheduling, vendors", () => {
    const keys = roleDefaultKeys("Warehouse");
    for (const r of ["dashboard", "projects", "sites", "inventory", "purchaseOrders", "rmas", "subcontractors", "scheduling", "vendors"]) {
      expect(keys.has(`${r}:view`), r).toBe(true);
    }
  });

  it("never sees quotes, clients, contracts, invoices, banking, reports, devices or project money", () => {
    const keys = roleDefaultKeys("Warehouse");
    for (const r of ["quotes", "clients", "financials", "reports", "devices", "users", "settings"]) {
      expect(keys.has(`${r}:view`), r).toBe(false);
    }
    expect(hasPermission("Warehouse", "projects", "viewCost")).toBe(false);
    expect(hasPermission("Warehouse", "subcontractors", "viewCost")).toBe(false);
    expect(hasPermission("Warehouse", "vendors", "manage")).toBe(false);
    expect(hasPermission("Warehouse", "financials", "edit")).toBe(false);
  });

  it("inventory full: delete a part, adjust stock, reverse a receipt — three named switches (0159)", () => {
    expect(hasPermission("Warehouse", "inventory", "delete")).toBe(true);
    expect(hasPermission("Warehouse", "inventory", "adjustStock")).toBe(true);
    expect(hasPermission("Warehouse", "inventory", "reverseReceipt")).toBe(true);
    // the 0158 placeholders are gone
    expect(hasPermission("Warehouse", "inventory", "manage")).toBe(false);
    expect(hasPermission("Warehouse", "purchaseOrders", "delete")).toBe(false);
  });

  it("is company-wide (records:viewCompany), without the all-contracts switch", () => {
    expect(hasPermission("Warehouse", "records", "viewCompany")).toBe(true);
    expect(hasPermission("Warehouse", "records", "viewAllContracts")).toBe(false);
  });

  it("is one of the 8 matrix roles", () => {
    expect(ALL_ROLES).toContain("Warehouse");
    expect(ALL_ROLES).toHaveLength(8);
  });
});

describe("server/client mapping now AGREE (divergence fixed)", () => {
  it("DbRole Warehouse → Role Warehouse on BOTH adapters", () => {
    expect(adaptDbRole("Warehouse")).toBe("Warehouse");
    expect(normalizeDbRole("Warehouse")).toBe("Warehouse");
    expect(adaptDbRole("Warehouse")).toBe(normalizeDbRole("Warehouse"));
  });
});

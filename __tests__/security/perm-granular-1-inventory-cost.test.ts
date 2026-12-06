// PERM-GRANULAR-1 Step 2.2 — inventory cost: viewing (inventory:viewCost) and changing
// (inventory:editCost) are separate switches. Without editCost the stored / default cost
// is kept ("restore on save"), so a redacted form can't blank a real cost.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({ perms: new Set<string>(), defaults: new Map<string, number | null>() }));
vi.mock("@/lib/permissions/resolve", () => ({ can: async (r: string, a: string) => h.perms.has(`${r}:${a}`) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        in: async (_c: string, ids: string[]) => ({
          data: ids.filter((i) => h.defaults.has(i)).map((i) => ({ id: i, default_unit_cost: h.defaults.get(i) })),
          error: null,
        }),
      }),
    }),
  }),
}));

import { inventoryCostGates, restorePoLineCosts, defaultCostOrZero } from "@/lib/permissions/inventory-cost";
import { ALL_ROLES, hasPermission } from "@/lib/permissions";

const ROOT = join(__dirname, "..", "..");

beforeEach(() => {
  h.perms = new Set();
  h.defaults = new Map([["p1", 12.5], ["p2", null]]);
});

describe("the switches", () => {
  it("editCost without viewCost is not a change right (no blind edits)", async () => {
    h.perms = new Set(["inventory:editCost"]);
    expect(await inventoryCostGates()).toEqual({ canSeeCost: false, canEditCost: false });
    h.perms = new Set(["inventory:viewCost", "inventory:editCost"]);
    expect(await inventoryCostGates()).toEqual({ canSeeCost: true, canEditCost: true });
  });

  it.each(ALL_ROLES)("%s: can change cost exactly when it could write inventory before", (role) => {
    const couldWrite = (["create", "edit", "delete"] as const).some((a) => hasPermission(role, "inventory", a));
    expect(hasPermission(role, "inventory", "editCost") && hasPermission(role, "inventory", "viewCost")).toBe(couldWrite);
  });
});

describe("restore on save", () => {
  it("a PO line keeps its stored cost (matched by product + description), even when the form sent 0 / null", async () => {
    const out = await restorePoLineCosts(
      [{ product_id: "p1", description: "A", quantity: 2, unit_cost: 0 }, { product_id: null, description: "free", quantity: 1, unit_cost: 999 }],
      [{ product_id: "p1", description: "A", unit_cost: 40 }, { product_id: null, description: "free", unit_cost: 7 }]
    );
    expect(out.map((l) => l.unit_cost)).toEqual([40, 7]);
  });

  it("a new line takes the product's default cost (0 for a free-text line or no default)", async () => {
    const out = await restorePoLineCosts([
      { product_id: "p1", quantity: 1, unit_cost: 999 },
      { product_id: "p2", quantity: 1, unit_cost: 999 },
      { product_id: null, description: "x", quantity: 1, unit_cost: 999 },
    ]);
    expect(out.map((l) => l.unit_cost)).toEqual([12.5, 0, 0]);
  });

  it("a received / manual lot without editCost costs the product default", async () => {
    expect(await defaultCostOrZero("p1")).toBe(12.5);
    expect(await defaultCostOrZero("p2")).toBe(0);
  });
});

describe("every cost write goes through the gate", () => {
  const inv = readFileSync(join(ROOT, "app/(app)/inventory/actions.ts"), "utf8");
  const po = readFileSync(join(ROOT, "app/(app)/purchase-orders/actions.ts"), "utf8");
  const body = (src: string, fn: string) => {
    const i = src.indexOf(`export async function ${fn}(`);
    expect(i, fn).toBeGreaterThan(-1);
    return src.slice(i, src.indexOf("export async function", i + 10));
  };

  it.each(["createProductAction", "updateProductAction", "importProductsAction", "addManualStockAction", "receiveStockAction", "updateStockUnitAction"])(
    "inventory %s",
    (fn) => expect(body(inv, fn)).toContain("inventoryCostGates()")
  );

  it.each(["createPurchaseOrderAction", "updatePurchaseOrderAction"])("purchase orders %s", (fn) => {
    expect(body(po, fn)).toContain("inventoryCostGates()");
    expect(body(po, fn)).toContain("restorePoLineCosts(");
  });
});

describe("migration 0155", () => {
  const sql = readFileSync(join(ROOT, "supabase/migrations/0155_inventory_edit_cost_split.sql"), "utf8");
  it("grants editCost to PM and Warehouse, audited, and checks no writer is left out", () => {
    expect(sql).toMatch(/\('ProjectManager', 'inventory', 'editCost'\)/);
    expect(sql).toMatch(/\('Warehouse', 'inventory', 'editCost'\)/);
    expect(sql.match(/'role_baseline_grant'/g)).toHaveLength(2);
    expect(sql).toContain("RAISE EXCEPTION '0155: inventory writer without editCost");
    expect(sql).toContain("RAISE EXCEPTION '0155: editCost without viewCost");
  });
  it("removes nothing", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bDELETE FROM|\bUPDATE public\.|\bALTER TABLE\b/);
  });
});

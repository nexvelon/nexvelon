// PERM-GRANULAR-1 Step 3 addendum (Jay, 2026-12-06):
//   inventory:delete / inventory:adjustStock / inventory:reverseReceipt are three separate
//   switches (Warehouse holds all three), and a manual stock add, a manual removal and a
//   receipt reversal each record WHO, WHEN and a MANDATORY REASON — on the part's history
//   and in the Stock adjustments report. stock_adjustments is append-only.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_RESOURCES, ALL_ACTIONS, isApplicableCell, hasPermission } from "@/lib/permissions";
import { REPORT_CATALOG } from "@/lib/reports/catalog";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const actions = read("app/(app)/inventory/actions.ts");
const body = (fn: string) => {
  const i = actions.indexOf(`export async function ${fn}(`);
  expect(i, fn).toBeGreaterThan(-1);
  return actions.slice(i, actions.indexOf("export async function", i + 10));
};

describe("three separate switches", () => {
  it("each stock task checks its own switch", () => {
    expect(body("addManualStockAction")).toContain('can("inventory", "adjustStock")');
    expect(body("deleteStockUnitAction")).toContain('action: "adjustStock"');
    expect(body("deleteReceivedPurchaseOrderAction")).toContain('can("inventory", "reverseReceipt")');
    expect(body("deleteProductAction")).toContain('can("inventory", "delete")');
  });

  it("Warehouse holds all three; Jay can take one away without the others", () => {
    for (const a of ["delete", "adjustStock", "reverseReceipt"] as const) {
      expect(hasPermission("Warehouse", "inventory", a)).toBe(true);
    }
    for (const role of ["ProjectManager", "SalesRep", "Accountant", "Technician", "ViewOnly", "Subcontractor"] as const) {
      expect(hasPermission(role, "inventory", "adjustStock")).toBe(false);
      expect(hasPermission(role, "inventory", "reverseReceipt")).toBe(false);
    }
  });

  it("the stock switches are grid cells for Inventory only ('—' elsewhere)", () => {
    expect(ALL_ACTIONS).toEqual(expect.arrayContaining(["adjustStock", "reverseReceipt"]));
    for (const r of ALL_RESOURCES) {
      expect(isApplicableCell(r, "adjustStock")).toBe(r === "inventory");
      expect(isApplicableCell(r, "reverseReceipt")).toBe(r === "inventory");
      expect(isApplicableCell(r, "view")).toBe(true);
    }
  });
});

describe("who, when and a mandatory reason", () => {
  it.each(["addManualStockAction", "deleteStockUnitAction", "deleteReceivedPurchaseOrderAction"])(
    "%s refuses a blank reason before touching stock, then records the adjustment",
    (fn) => {
      const b = body(fn);
      const check = b.indexOf("checkReason(");
      expect(check).toBeGreaterThan(-1);
      expect(b).toContain("if (!why.ok) return { ok: false, error: why.error };");
      expect(b).toContain("recordStockAdjustment({");
      const stockCall = Math.max(b.indexOf("await addManualStock("), b.indexOf("await deleteStockUnit("), b.indexOf("await deleteReceivedPurchaseOrder("));
      expect(check).toBeLessThan(stockCall);
    }
  );

  it("checkReason rejects blank / whitespace / too short, keeps a real one", async () => {
    const { checkReason } = await import("@/lib/api/stock-adjustments");
    for (const bad of ["", "   ", "x", " ab ", null, undefined, 42]) expect(checkReason(bad).ok).toBe(false);
    expect(checkReason("  counted 3 short on shelf B  ")).toEqual({ ok: true, reason: "counted 3 short on shelf B" });
  });

  it("the screens ask for it: Add stock has a required Reason; remove / reverse prompt for one", () => {
    const form = read("components/modules/inventory/AddStockForm.tsx");
    expect(form).toContain('htmlFor="stock-reason"');
    expect(form).toContain("reason: reason.trim(),");
    const detail = read("app/(app)/inventory/[id]/ProductDetailClient.tsx");
    expect(detail).toContain("deleteStockUnitAction(unitId, product.id, reason)");
    expect(detail).toMatch(/deleteReceivedPurchaseOrderAction\(\s+poNumber,\s+product\.id,\s+reason\s+\)/);
  });

  it("shown on the part's history and in an inventory report", () => {
    expect(read("app/(app)/inventory/[id]/ProductDetailClient.tsx")).toContain("<StockAdjustmentsPanel adjustments={adjustments} />");
    expect(read("app/(app)/inventory/[id]/page.tsx")).toContain("listStockAdjustmentsForProduct(id)");
    expect(REPORT_CATALOG["stock-adjustments"].gate).toEqual({ resource: "inventory", action: "view" });
  });
});

describe("migration 0159", () => {
  const sql = read("supabase/migrations/0159_stock_task_switches_and_adjustments.sql");
  it("the record requires a non-blank reason and an actor, and is append-only", () => {
    expect(sql).toContain("reason      text NOT NULL CHECK (length(btrim(reason)) >= 3)");
    expect(sql).toContain("actor_id    uuid NOT NULL DEFAULT auth.uid()");
    expect(sql).toContain("REVOKE UPDATE, DELETE, TRUNCATE ON public.stock_adjustments FROM PUBLIC, anon, authenticated;");
    expect(sql).not.toMatch(/CREATE POLICY \w+ ON public\.stock_adjustments FOR (UPDATE|DELETE|ALL)/);
    expect(sql).toMatch(/FOR INSERT TO authenticated\s+WITH CHECK \(\s+actor_id = auth\.uid\(\)/);
  });
  it("moves Warehouse to the named switches, audited", () => {
    expect(sql).toMatch(/\('Warehouse', 'inventory', 'adjustStock'\)/);
    expect(sql).toMatch(/\('Warehouse', 'inventory', 'reverseReceipt'\)/);
    expect(sql.match(/'role_baseline_(grant|revoke)'/g)).toHaveLength(4);
  });
});

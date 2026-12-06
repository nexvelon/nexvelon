// Cost-leak fix (docs/COST_VISIBILITY_CROSS_MODULE.md §4, points 1–4).
//
// One rule: a figure about a project needs projects:viewCost, whichever screen shows it.
// Module cost switches (inventory:viewCost, financials:view, …) cover catalogue- and
// company-level figures only. So a PM (inventory:viewCost, financials:view, no
// projects:viewCost) and Warehouse (inventory:viewCost) stop seeing project cost through
// the inventory, PO, bill and activity screens, while still seeing the records.
//
// This file proves the helpers (null, never 0; fail closed), the activity-log masking
// (money keys only — cost_center labels survive), and that each leaking surface now
// applies the rule (source checks, like the other PERM-GRANULAR-1 suites).

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({ perms: new Set<string>(), throws: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/permissions/resolve", () => ({
  can: async (r: string, a: string) => {
    if (h.throws) throw new Error("boom");
    return h.perms.has(`${r}:${a}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

import {
  canSeeProjectCost,
  isProjectTagged,
  mayShowCost,
  projectAttributedGates,
  redactRowsCost,
} from "@/lib/permissions/project-attributed-cost";
import { costPermFor, redactActivityCosts, HIDDEN_VALUE } from "@/lib/api/activity-log";
import { redactPurchaseOrderDetailCosts } from "@/lib/api/purchase-orders";

const root = process.cwd();
const src = (p: string) => readFileSync(join(root, p), "utf8");

beforeEach(() => {
  h.perms = new Set();
  h.throws = false;
});

describe("project-attributed cost helpers", () => {
  it("a project/job record needs both switches; an untagged one only the module switch", () => {
    const g = { moduleCost: true, projectCost: false };
    expect(mayShowCost({ project_id: null, job_id: null }, g)).toBe(true);
    expect(mayShowCost({ project_id: "p1", job_id: null }, g)).toBe(false);
    expect(mayShowCost({ project_id: null, job_id: "j1" }, g)).toBe(false);
    expect(mayShowCost({ project_id: "p1" }, { moduleCost: true, projectCost: true })).toBe(true);
    expect(mayShowCost({ project_id: null }, { moduleCost: false, projectCost: true })).toBe(false);
  });

  it("redacts to null, never 0, and keeps the row", () => {
    const rows = [
      { id: "a", project_id: "p1", job_id: null, total: 500 },
      { id: "b", project_id: null, job_id: null, total: 200 },
    ];
    const out = redactRowsCost(rows, "total", { moduleCost: true, projectCost: false });
    expect(out).toEqual([
      { id: "a", project_id: "p1", job_id: null, total: null },
      { id: "b", project_id: null, job_id: null, total: 200 },
    ]);
  });

  it("resolves projects:viewCost and fails closed", async () => {
    expect(await canSeeProjectCost()).toBe(false);
    h.perms.add("projects:viewCost");
    expect(await canSeeProjectCost()).toBe(true);
    h.throws = true;
    expect(await canSeeProjectCost()).toBe(false);
    expect(await projectAttributedGates(true)).toEqual({ moduleCost: true, projectCost: false });
  });

  it("isProjectTagged", () => {
    expect(isProjectTagged({})).toBe(false);
    expect(isProjectTagged({ job_id: "j" })).toBe(true);
  });

  it("a redacted PO detail blanks every money figure and says so", () => {
    const d = redactPurchaseOrderDetailCosts({
      header: { id: "po1", tax_amount: 13, project_id: "p1" } as never,
      lines: [{ id: "l1", unit_cost: 9.5, quantity: 2 } as never],
    });
    expect(d.costs_hidden).toBe(true);
    expect(d.header.tax_amount).toBeNull();
    expect(d.lines[0].unit_cost).toBeNull();
    expect(d.lines[0].quantity).toBe(2);
  });
});

describe("activity log: cost values need the matching switch", () => {
  it("maps only money keys, never cost-centre labels", () => {
    expect(costPermFor("inventory", "default_unit_cost")).toEqual(["inventory", "viewCost"]);
    expect(costPermFor("inventory", "unit_cost")).toEqual(["inventory", "viewCost"]);
    expect(costPermFor("subcontractor", "default_labour_rate")).toEqual(["subcontractors", "viewCost"]);
    expect(costPermFor("tech", "default_cost_rate")).toEqual(["projects", "viewCost"]);
    expect(costPermFor("job", "unit_cost")).toEqual(["projects", "viewCost"]);
    for (const k of ["cost_center", "cost_center_name", "cost_centers_added", "cost_code_id", "name", "quantity"]) {
      expect(costPermFor("project", k)).toBeNull();
    }
  });

  it("masks values (keeps the row, who and when) unless the reader holds the switch", async () => {
    const rows = [
      {
        entity_type: "inventory",
        changes: { default_unit_cost: { from: 12, to: 15 }, name: { from: "A", to: "B" } },
      },
      { entity_type: "project", changes: { cost_center: { from: null, to: "CC-1" } } },
    ];
    const hidden = await redactActivityCosts(rows);
    expect(hidden[0].changes).toEqual({
      default_unit_cost: { from: HIDDEN_VALUE, to: HIDDEN_VALUE },
      name: { from: "A", to: "B" },
    });
    expect(hidden[1]).toBe(rows[1]);

    h.perms.add("inventory:viewCost");
    const shown = await redactActivityCosts(rows);
    expect(shown[0]).toBe(rows[0]);
  });

  it("a cleared value stays visibly cleared (null is not masked)", async () => {
    const [r] = await redactActivityCosts([
      { entity_type: "inventory", changes: { default_unit_cost: { from: 12, to: null } } },
    ]);
    expect(r.changes).toEqual({ default_unit_cost: { from: HIDDEN_VALUE, to: null } });
  });

  it("both readers of the log apply it", () => {
    const s = src("lib/api/activity-log.ts");
    expect(s.match(/await redactActivityCosts\(/g)?.length).toBe(2);
  });
});

describe("each leaking surface now applies the rule", () => {
  it("1. project and job rollups blank Materials", () => {
    const r = src("app/(app)/projects/rollup-actions.ts");
    expect(r).toMatch(/rollup\.perProject\.materials = null/);
    expect(r).toMatch(/rollup\.perCostCenter\[k\]\.materials = null/);
    expect(r).toMatch(/j\.materials = null/);
    const job = src("app/(app)/projects/[id]/jobs/[jobId]/page.tsx");
    expect(job).toMatch(/materials: null,/);
  });

  it("2. the job page blanks PO totals without projects:viewCost", () => {
    const job = src("app/(app)/projects/[id]/jobs/[jobId]/page.tsx");
    expect(job).toMatch(/canViewFinancials\s*\?\s*purchaseOrders\s*:\s*purchaseOrders\.map\(\(po\) => \(\{ \.\.\.po, total: null \}\)\)/);
  });

  it("3. PO list, detail, PDF and edit honour project tags", () => {
    const a = src("app/(app)/purchase-orders/actions.ts");
    expect(a).toMatch(/redactRowsCost\(orders, "total", g\)/);
    expect(a).toMatch(/redactPurchaseOrderDetailCosts\(detail\)/);
    expect(a).toMatch(/its costs need the projects:viewCost permission/);
    expect(a).toMatch(/!canEditCost \|\| projectBlind/);
    expect(src("app/(app)/purchase-orders/page.tsx")).toMatch(/redactRowsCost\(/);
    expect(src("app/(app)/inventory/page.tsx")).toMatch(/pg\.moduleCost && pg\.projectCost/);
  });

  it("3. billable materials, part-page lots and lot picker need projects:viewCost", () => {
    expect(src("app/(app)/invoices/actions.ts")).toMatch(/inventoryCost && \(await canSeeProjectCost\(\)\)/);
    const part = src("app/(app)/inventory/[id]/page.tsx");
    expect(part).toMatch(/!s\.current_cost_center_id \|\| pg\.projectCost/);
    expect(part).toMatch(/redactRowsCost\(/);
    expect(src("app/(app)/inventory/actions.ts")).toMatch(/!s\.current_cost_center_id \|\| projectCost/);
  });

  it("3. project/job vendor bills hide their amounts on every bill read", () => {
    const f = src("app/(app)/financials/actions.ts");
    expect(f.match(/redactProjectBillRows\(await list/g)?.length).toBe(3);
    expect(f).toMatch(/redactProjectBillDetail\(await getBillById\(id\)\)/);
  });
});

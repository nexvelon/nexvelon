// PERM-GRANULAR-1 (1d) — project cost is gated in the database (migration 0152).
//
// Jay (2026-12-05, clarified — migration 0153): viewing and changing cost are TWO
// switches, both grantable per role and per person, both audited:
//   projects:viewCost → see project cost   (Admin, Accountant)
//   projects:editCost → change it          (Admin only; needs viewCost too)
// Project Managers get neither by default; granted viewCost later, they still can't
// change cost until editCost is granted separately.
//
// The behaviour is proven live by supabase/tests/perm_granular_1_project_cost_check.sql
// (120 checks, six people incl. a per-person grant and a per-person deny). This file
// keeps the app in step: the cost helper merges null (never 0) and fails closed, the
// switches resolve as Jay set them, a redacted editor can't zero a cost, no code reads
// the cost columns directly, and the migration keeps its shape.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  perms: new Set<string>(),
  rpc: vi.fn(),
  updates: [] as Record<string, unknown>[],
  inserts: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/permissions/resolve", () => ({
  can: async (r: string, a: string) => h.perms.has(`${r}:${a}`),
}));

// A tiny client: rpc() for the gated reads; from() records writes for line items.
function chain(table: string) {
  const c: Record<string, unknown> = {};
  const self = () => c;
  for (const m of ["select", "eq", "is", "in", "order", "limit"]) c[m] = self;
  c.maybeSingle = async () => ({
    data: table === "job_line_items" ? { id: "li1", job_id: "j1", cost_center_id: null, sort_order: 0 } : null,
    error: null,
  });
  c.single = async () => ({ data: { id: "new1" }, error: null });
  c.update = (row: Record<string, unknown>) => { h.updates.push(row); return { eq: async () => ({ error: null }) }; };
  c.insert = (row: Record<string, unknown>) => { h.inserts.push(row); return c; };
  c.then = (res: (v: unknown) => void) => res({ data: [], error: null });
  return c;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: h.rpc, from: (t: string) => chain(t) }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("service role not expected here"); } }));
vi.mock("@/lib/api/quotes", () => ({ getQuoteById: async () => null }));

import {
  projectCostGates,
  withLineItemCosts,
  withLabourCosts,
  withTechRates,
  LINE_ITEM_COLUMNS,
  LABOUR_COLUMNS,
  TECH_COLUMNS,
} from "@/lib/permissions/project-cost";
import { updateLineItem, createLineItem } from "@/lib/api/job-line-items";
import { ALL_ACTIONS, hasPermission } from "@/lib/permissions";

const ROOT = join(__dirname, "..", "..");
const sql = readFileSync(join(ROOT, "supabase/migrations/0152_project_cost_gate.sql"), "utf8");

beforeEach(() => {
  h.perms = new Set();
  h.rpc.mockReset();
  h.updates = [];
  h.inserts = [];
});

describe("the two switches", () => {
  it("are grid cells Jay can set per role and per person", () => {
    expect(ALL_ACTIONS).toContain("viewCost");
    expect(ALL_ACTIONS).toContain("editCost");
  });

  it("role baselines: Admin sees and changes; Accountant only sees; everyone else neither", () => {
    expect(hasPermission("Admin", "projects", "viewCost")).toBe(true);
    expect(hasPermission("Admin", "projects", "editCost")).toBe(true);
    expect(hasPermission("Accountant", "projects", "viewCost")).toBe(true);
    expect(hasPermission("Accountant", "projects", "editCost")).toBe(false);
    for (const r of ["ProjectManager", "SalesRep", "Technician", "Subcontractor", "ViewOnly", "Warehouse"] as const) {
      expect(hasPermission(r, "projects", "viewCost")).toBe(false);
      expect(hasPermission(r, "projects", "editCost")).toBe(false);
    }
  });

  it("editCost without viewCost is not a change right (no blind edits)", async () => {
    h.perms = new Set(["projects:editCost"]);
    expect(await projectCostGates()).toEqual({ canSeeCost: false, canEditCost: false });
    h.perms = new Set(["projects:viewCost"]);
    expect(await projectCostGates()).toEqual({ canSeeCost: true, canEditCost: false });
    h.perms = new Set(["projects:viewCost", "projects:editCost"]);
    expect(await projectCostGates()).toEqual({ canSeeCost: true, canEditCost: true });
  });
});

describe("merging the gated costs", () => {
  it("returns the real values the database hands back", async () => {
    h.rpc.mockResolvedValue({ data: [{ id: "a", unit_cost: "40", quoted_unit_cost: 38 }], error: null });
    const [row] = await withLineItemCosts([{ id: "a" }]);
    expect(row).toEqual({ id: "a", unit_cost: 40, quoted_unit_cost: 38 });
    expect(h.rpc).toHaveBeenCalledWith("nx_line_item_costs", { p_ids: ["a"] });
  });

  it("null — never 0 — when the database returns nothing (no projects:viewCost)", async () => {
    h.rpc.mockResolvedValue({ data: [], error: null });
    expect(await withLineItemCosts([{ id: "a" }])).toEqual([{ id: "a", unit_cost: null, quoted_unit_cost: null }]);
    expect(await withLabourCosts([{ id: "b" }])).toEqual([{ id: "b", cost_rate: null, amount: null }]);
    expect(await withTechRates([{ id: "c" }])).toEqual([{ id: "c", default_cost_rate: null }]);
  });

  it("fails closed: a database error means no cost, not a crash or a wrong value", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    h.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await withLabourCosts([{ id: "b" }])).toEqual([{ id: "b", cost_rate: null, amount: null }]);
  });

  it("makes no call for an empty list", async () => {
    expect(await withTechRates([])).toEqual([]);
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("restore-on-save: a caller without projects:editCost can't change a cost", () => {
  beforeEach(() => h.rpc.mockResolvedValue({ data: [], error: null }));

  it("updateLineItem leaves the stored cost alone (the form sends null or the old value)", async () => {
    h.perms = new Set(["projects:viewCost"]); // a PM
    await updateLineItem({ id: "li1", patch: { unitCost: 0, description: "x" }, actorId: "u1" });
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]).not.toHaveProperty("unit_cost");
    expect(h.updates[0]).toMatchObject({ description: "x" });
  });

  it("a cost-only patch from such a caller writes nothing at all", async () => {
    h.perms = new Set();
    await updateLineItem({ id: "li1", patch: { unitCost: 99 }, actorId: "u1" });
    expect(h.updates).toEqual([]);
  });

  it("an editCost holder's cost change goes through", async () => {
    h.perms = new Set(["projects:viewCost", "projects:editCost"]);
    await updateLineItem({ id: "li1", patch: { unitCost: 41 }, actorId: "u1" });
    expect(h.updates[0]).toMatchObject({ unit_cost: 41 });
  });

  it("a manual add by such a caller stores cost 0 (\"not entered\"), never their number", async () => {
    h.perms = new Set(["projects:viewCost"]);
    await createLineItem({
      jobId: "j1", costCenterId: null, lineKind: "labour", itemCode: null, description: "Labour",
      category: null, quantity: 8, unitCost: 87, unitPrice: 145, discountPct: 0, taxable: true,
      sortOrder: 0, actorId: "u1",
    });
    expect(h.inserts[0]).toMatchObject({ unit_cost: 0, unit_price: 145 });
  });
});

// ── No code reads the cost columns directly (the database would refuse it) ──────
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const GATED: Record<string, RegExp> = {
  job_line_items: /\bunit_cost\b|\bquoted_unit_cost\b/,
  labour_entries: /\bcost_rate\b|\bamount\b/,
  techs: /\bdefault_cost_rate\b/,
};

describe("every read of a gated table names its columns, without the cost ones", () => {
  const files = ["app", "lib", "components"].flatMap((d) => sourceFiles(join(ROOT, d)));

  it.each(Object.keys(GATED))("%s", (table) => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      let i = text.indexOf(`.from("${table}")`);
      while (i !== -1) {
        // The next .select( in this chain (before a statement end).
        const tail = text.slice(i, i + 400);
        const end = tail.search(/;\s*\n/);
        const stmt = end === -1 ? tail : tail.slice(0, end);
        const sel = stmt.match(/\.select\(\s*([^,)]*)/);
        // A read on the service-role client is a deliberate server-side copy (clone),
        // after the caller's own visible read — not a signed-in read.
        const onServiceRole = text.slice(Math.max(0, i - 80), i).includes("createAdminClient()");
        if (sel && !onServiceRole) {
          const arg = sel[1].trim();
          const literal = arg.match(/^["'`]([\s\S]*)["'`]$/)?.[1];
          if (literal !== undefined && (literal.includes("*") || GATED[table].test(literal))) {
            offenders.push(`${f.replace(ROOT + "/", "")}: select(${arg})`);
          }
        }
        i = text.indexOf(`.from("${table}")`, i + 1);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the shared column lists leave the cost columns out", () => {
    expect(LINE_ITEM_COLUMNS).not.toMatch(GATED.job_line_items);
    expect(LABOUR_COLUMNS).not.toMatch(GATED.labour_entries);
    expect(TECH_COLUMNS).not.toMatch(GATED.techs);
  });
});

describe("migration 0153 — the clarified defaults", () => {
  const fix = readFileSync(join(ROOT, "supabase/migrations/0153_project_cost_defaults.sql"), "utf8");
  it("removes PM viewCost and Accountant editCost, audited, and nothing else", () => {
    expect(fix).toMatch(/DELETE FROM public\.role_permission_matrix\s+WHERE \(role, resource, action\) IN \(\('ProjectManager', 'projects', 'viewCost'\),\s+\('Accountant', 'projects', 'editCost'\)\);/);
    expect(fix.match(/'role_baseline_revoke'/g)).toHaveLength(2);
    expect(fix).toContain("IF v_n <> 2 THEN RAISE EXCEPTION '0153: expected 2 audit rows");
    const code = fix.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code.match(/DELETE FROM/g)).toHaveLength(1);
    expect(code).not.toMatch(/\bUPDATE public\.|\bALTER TABLE\b|INSERT INTO public\.role_permission_matrix/);
  });
});

describe("migration 0152", () => {
  it("re-grants SELECT column by column, never the cost columns", () => {
    for (const [table, re] of Object.entries(GATED)) {
      expect(sql).toContain(`REVOKE SELECT ON public.${table} FROM PUBLIC, anon, authenticated;`);
      const grant = sql.slice(sql.indexOf("GRANT SELECT (", sql.indexOf(`REVOKE SELECT ON public.${table}`)));
      const cols = grant.slice(0, grant.indexOf(")"));
      expect(cols).not.toMatch(re);
    }
  });

  it("the read functions return cost only with viewCost, and only for rows the caller can see", () => {
    for (const [fn, vis] of [
      ["nx_line_item_costs", "nx_can_see_job(li.job_id)"],
      ["nx_labour_costs", "nx_can_see_cost_center(le.cost_center_id)"],
      ["nx_tech_cost_rates", null],
    ] as const) {
      const body = sql.slice(sql.indexOf(`FUNCTION public.${fn}(`), sql.indexOf("$$;", sql.indexOf(`FUNCTION public.${fn}(`)));
      expect(body).toContain("public.nx_can_see_project_cost()");
      if (vis) expect(body).toContain(vis);
    }
  });

  it("editCost needs viewCost too", () => {
    const body = sql.slice(sql.indexOf("FUNCTION public.nx_can_edit_project_cost()"));
    expect(body.slice(0, 300)).toContain("nx_has_perm('projects', 'viewCost') AND public.nx_has_perm('projects', 'editCost')");
  });

  it("guards line-item cost writes, labour, snapshots and techs", () => {
    expect(sql).toMatch(/CREATE TRIGGER job_line_items_guard_cost\s+BEFORE INSERT OR UPDATE ON public\.job_line_items/);
    const labour = sql.slice(sql.indexOf("CREATE POLICY labour_entries_scope_write"));
    expect(labour.slice(0, labour.indexOf(";"))).toMatch(/USING \(public\.nx_can_edit_project_cost\(\)[\s\S]*WITH CHECK \(public\.nx_can_edit_project_cost\(\)/);
    const snapSel = sql.slice(sql.indexOf("CREATE POLICY margin_snapshots_scope_select"));
    expect(snapSel.slice(0, snapSel.indexOf(";"))).toContain("nx_can_see_project_cost()");
    const snapW = sql.slice(sql.indexOf("CREATE POLICY margin_snapshots_scope_write"));
    expect(snapW.slice(0, snapW.indexOf(";"))).toContain("nx_can_edit_project_cost()");
    expect(sql).toContain("DROP POLICY IF EXISTS techs_write_authenticated ON public.techs;");
    expect(sql).toMatch(/CREATE POLICY techs_write_admin ON public\.techs FOR ALL TO authenticated\s+USING \(public\.is_admin\(\)\) WITH CHECK \(public\.is_admin\(\)\)/);
  });

  it("matches the code baselines and audits every grant with a reason", () => {
    expect(sql).toMatch(/\('Accountant', 'projects', 'viewCost'\)/);
    expect(sql).toMatch(/\('Accountant', 'projects', 'editCost'\)/);
    expect(sql).toMatch(/\('ProjectManager', 'projects', 'viewCost'\)/);
    expect(sql).not.toMatch(/\('ProjectManager', 'projects', 'editCost'\)/);
    expect(sql).toContain("IF v_n <> 21 THEN RAISE EXCEPTION '0152: expected 21 audit rows");
    expect(sql).toContain("can view but not change, until I allow PM");
  });

  it("updates and deletes no existing row and alters no table", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bUPDATE public\.|\bDELETE FROM|\bALTER TABLE\b/);
  });
});

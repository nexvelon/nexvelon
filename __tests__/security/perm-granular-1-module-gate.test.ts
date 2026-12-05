// PERM-GRANULAR-1 (1a) — the module permission gates BEFORE the scope level in the
// database (migration 0151). Before it, every read rule tested scope only, so a person
// with a module switched off still read that module's rows with a direct API call
// (proven live: Warehouse with quotes:view denied, at company-wide, read 11/11 quotes;
// after 0151: 0/11, and 11/11 again once the switch is back on).
//
// The behaviour itself is proven against the live database by
// supabase/tests/perm_granular_1_module_gate_check.sql (151 checks). This file keeps
// the migration honest: every module keeps its gate, the gate goes on BOTH the read
// rule and the write rule (permissive rules are OR'ed, so a gated SELECT next to an
// ungated FOR ALL would still leak), and the deliberate exceptions stay deliberate.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const sql = readFileSync(join(ROOT, "supabase/migrations/0151_module_gate_before_scope.sql"), "utf8");

/** The text of one CREATE POLICY statement. */
function policy(name: string): string {
  const start = sql.indexOf(`CREATE POLICY ${name} `);
  expect(start, `policy ${name} is created`).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf(";", start));
}

/** The body of one CREATE OR REPLACE FUNCTION. */
function fn(name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, `function ${name} is redefined`).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf("$$;", start));
}

// table → the module whose :view it requires
const TABLE_GATES: Record<string, string> = {
  quotes: "quotes",
  projects: "projects",
  purchase_orders: "purchaseOrders",
  rmas: "rmas",
  rma_lines: "rmas",
  devices: "devices",
  device_floors: "devices",
  project_deposits: "financials",
  holdback_releases: "financials",
  margin_snapshots: "financials",
  vendor_bills: "financials",
};

// per-record check → module (every child table that calls the check inherits it)
const CHECK_GATES: Record<string, string> = {
  nx_can_see_quote: "quotes",
  nx_can_see_project: "projects",
  nx_project_child_visible: "projects",
  nx_can_see_job: "projects",
  nx_can_see_cost_center: "projects",
  nx_can_see_site_log: "projects",
  nx_commissioning_run_on_my_sites: "projects",
  nx_can_see_invoice: "financials",
  nx_can_see_schedule_job: "scheduling",
  nx_can_see_contract: "clients", // the Service Contracts module is governed by `clients` (NAV-1)
};

describe("0151 — the gate itself", () => {
  it("is the ordinary permission check (deny > grant > role; Admin always)", () => {
    expect(fn("nx_module_view")).toContain("SELECT public.nx_has_perm(p_resource, 'view')");
  });
});

describe("0151 — every gated table carries its module on BOTH rules", () => {
  it.each(Object.entries(TABLE_GATES))("%s requires %s:view", (table, mod) => {
    for (const p of [`${table}_scope_select`, `${table}_scope_write`]) {
      const text = policy(p);
      expect(text).toContain(`public.nx_module_view('${mod}')`);
      // A write rule's WITH CHECK must carry it too.
      if (p.endsWith("_write")) {
        const check = text.slice(text.indexOf("WITH CHECK"));
        expect(check).toContain(`public.nx_module_view('${mod}')`);
      }
    }
  });

  it("service contracts: read, update and delete all require clients:view", () => {
    for (const p of ["service_contracts_scope_select", "service_contracts_scope_update", "service_contracts_scope_delete"]) {
      expect(policy(p)).toContain("public.nx_module_view('clients')");
    }
  });
});

describe("0151 — every per-record check leads with its gate", () => {
  it.each(Object.entries(CHECK_GATES))("%s requires %s:view", (name, mod) => {
    expect(fn(name)).toMatch(new RegExp(`SELECT public\\.nx_module_view\\('${mod}'\\) AND \\(`));
  });

  it("nx_can_see_entity gates the branches that test a record inline", () => {
    const body = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.nx_can_see_entity("), sql.indexOf("END $$;"));
    expect(body).toMatch(/WHEN 'device' THEN RETURN public\.nx_module_view\('devices'\)/);
    expect(body).toMatch(/WHEN 'device_floor' THEN RETURN public\.nx_module_view\('devices'\)/);
    expect(body).toMatch(/WHEN 'purchase_order' THEN RETURN public\.nx_module_view\('purchaseOrders'\)/);
    expect(body).toMatch(/WHEN 'rma' THEN RETURN public\.nx_module_view\('rmas'\)/);
  });
});

describe("0151 — deliberate exceptions", () => {
  it("does not gate clients, sites or contacts (every module shows them as context)", () => {
    expect(sql).not.toMatch(/CREATE POLICY (clients|sites|contacts)_/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION public\.nx_can_see_(client|site)\(/);
  });

  it("does not gate the site helper other modules rely on", () => {
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION public\.nx_project_on_my_sites\(/);
  });

  it("writes no rows and alters no table", () => {
    const code = sql
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\b(INSERT INTO|UPDATE public\.|DELETE FROM|ALTER TABLE)\b/);
  });

  it("asserts its own result before it can be applied", () => {
    expect(sql).toContain("RAISE EXCEPTION '0151: rules without the module gate");
    expect(sql).toContain("RAISE EXCEPTION '0151: checks without the module gate");
  });
});

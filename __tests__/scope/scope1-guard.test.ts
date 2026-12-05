// SCOPE-1 guard — every table that links to a site, client, project, quote, job,
// invoice, contract or schedule job must be EITHER in migration 0141's scoped
// policy list OR on the allowlist below with a reason. A new site-linked table
// added later fails this test until someone decides how it is scoped — the
// per-site rule can't be silently bypassed by a new table.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "supabase/migrations");
const LINK_COLS = [
  "site_id", "project_id", "client_id", "quote_id", "job_id", "invoice_id",
  "contract_id", "service_contract_id", "commissioning_run_id", "site_log_id",
  "cost_center_id", "schedule_job_id",
];

/** Tables that link to scoped records but are deliberately NOT in 0141's list. */
const ALLOWLIST: Record<string, string> = {
  site_assignments: "The assignment table itself; own rows or Admin (its own policy in 0141).",
  client_assignments: "SCOPE-4 client grant table; own rows or Admin, Admin-only writes (its own policies in 0147).",
  service_contract_assignments: "SOLD-BY-1 contract share table; own rows or Admin, Admin-only writes (its own policies in 0148).",
  quote_audit_log: "Already Admin-only read (0038); writes are service-role.",
  inventory_stock:
    "Company stock, not site data (doc 2b). site_id only marks where a unit is allocated; the joined site name is hidden by the sites policy.",
};

function linkedTables(): Map<string, string> {
  const out = new Map<string, string>();
  const colRe = new RegExp(`^\\s*(${LINK_COLS.join("|")})\\s`, "m");
  for (const f of readdirSync(DIR).filter((n) => /^\d+_.*\.sql$/.test(n)).sort()) {
    const sql = readFileSync(join(DIR, f), "utf8");
    for (const m of sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\n\);/gi)) {
      if (colRe.test(m[2]) && !out.has(m[1])) out.set(m[1], f);
    }
    for (const m of sql.matchAll(/ALTER TABLE(?: IF EXISTS)?\s+(?:public\.)?(\w+)\s+ADD COLUMN(?: IF NOT EXISTS)?\s+(\w+)/gi)) {
      if (LINK_COLS.includes(m[2]) && !out.has(m[1])) out.set(m[1], f);
    }
  }
  return out;
}

function scopedTables(): Set<string> {
  const sql = readFileSync(join(DIR, "0141_scope1_site_visibility.sql"), "utf8");
  return new Set([...sql.matchAll(/^\s*\('(\w+)',\s*'(?:select|all|insert|update|delete)/gm)].map((m) => m[1]));
}

describe("SCOPE-1 guard: no site-linked table escapes the scoped list", () => {
  it("finds the tables it should (sanity)", () => {
    const linked = linkedTables();
    for (const t of ["sites", "quotes", "projects", "invoices", "schedule_jobs", "schedule_audit"]) {
      expect(linked.has(t), t).toBe(true);
    }
  });

  it("every linked table is scoped by 0141 or allowlisted with a reason", () => {
    const scoped = scopedTables();
    const missing = [...linkedTables().keys()].filter((t) => !scoped.has(t) && !(t in ALLOWLIST));
    expect(missing).toEqual([]);
  });

  it("the allowlist holds no table 0141 already scopes (no stale exceptions)", () => {
    const scoped = scopedTables();
    expect(Object.keys(ALLOWLIST).filter((t) => scoped.has(t))).toEqual([]);
  });

  it("activity_log is scoped separately (its own select policy)", () => {
    const sql = readFileSync(join(DIR, "0141_scope1_site_visibility.sql"), "utf8");
    expect(sql).toMatch(/CREATE POLICY activity_log_scope_select ON public\.activity_log/);
  });
});

// PERM-GRANULAR-1 Step 2.4 — viewing and changing are separate switches:
//   subcontractor labour rate — subcontractors:viewCost (see) / subcontractors:editCost (change)
//   vendor bank account       — financials:view (see, SEC-2) / vendors:manage (change)
// Each was granted to exactly the roles that could see / change it before (0157).

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_ROLES, hasPermission } from "@/lib/permissions";

const ROOT = join(__dirname, "..", "..");
const subs = readFileSync(join(ROOT, "app/(app)/subcontractors/actions.ts"), "utf8");
const vendors = readFileSync(join(ROOT, "app/(app)/vendors/actions.ts"), "utf8");
const body = (src: string, fn: string) => {
  const i = src.indexOf(`export async function ${fn}(`);
  expect(i, fn).toBeGreaterThan(-1);
  return src.slice(i, src.indexOf("export async function", i + 10));
};

// Warehouse is excluded: Step 3 (0158) then removed its subcontractor rate and vendor
// banking access on purpose (Jay's target — no money figures, no banking).
describe("nobody gained or lost anything", () => {
  it.each(ALL_ROLES.filter((r) => r !== "Warehouse"))("%s", (role) => {
    expect(hasPermission(role, "subcontractors", "viewCost")).toBe(hasPermission(role, "subcontractors", "view"));
    const couldEditSub = hasPermission(role, "subcontractors", "create") || hasPermission(role, "subcontractors", "edit");
    expect(hasPermission(role, "subcontractors", "editCost")).toBe(couldEditSub);
    const couldWriteVendor = hasPermission(role, "inventory", "create") || hasPermission(role, "inventory", "edit");
    expect(hasPermission(role, "vendors", "manage")).toBe(couldWriteVendor);
  });
});

describe("the switches are honoured", () => {
  it("subcontractor reads hide the rate without viewCost (null, never 0)", () => {
    expect(body(subs, "listSubcontractorsAction")).toContain("canSeeRate ? rows : rows.map(hideRate)");
    expect(body(subs, "getSubcontractorAction")).toContain("!canSeeRate ? hideRate(sub) : sub");
    expect(subs).toContain("return { ...row, default_labour_rate: null };");
  });
  it("subcontractor writes keep the stored rate without editCost (+viewCost)", () => {
    expect(subs).toContain("canEditRate: view && edit");
    expect(body(subs, "createSubcontractorAction")).toContain("canEditRate ? payload : { ...payload, default_labour_rate: null }");
    expect(body(subs, "updateSubcontractorAction")).toContain("delete patch.default_labour_rate;");
  });
  it("vendor create / update drop a bank account change without vendors:manage", () => {
    expect(vendors).toContain('if (await can("vendors", "manage")) return payload;');
    expect(body(vendors, "createVendorAction")).toContain("stripBankingUnlessAllowed(payload)");
    expect(body(vendors, "updateVendorAction")).toContain("payload = await stripBankingUnlessAllowed(payload);");
  });
});

describe("migration 0157", () => {
  const sql = readFileSync(join(ROOT, "supabase/migrations/0157_sub_rate_vendor_banking_split.sql"), "utf8");
  it("derives every grant from what the role held, audited", () => {
    expect(sql).toContain("WHERE m.resource = 'subcontractors' AND m.action = 'view' AND m.role <> 'Admin'");
    expect(sql).toContain("WHERE m.resource = 'subcontractors' AND m.action IN ('create', 'edit') AND m.role <> 'Admin'");
    expect(sql).toContain("WHERE m.resource = 'inventory' AND m.action IN ('create', 'edit') AND m.role <> 'Admin'");
    expect(sql).toContain("IF v_n <> 8 THEN RAISE EXCEPTION '0157: expected 8 audit rows");
  });
  it("removes nothing", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bDELETE FROM|\bUPDATE public\.|\bALTER TABLE\b/);
  });
});

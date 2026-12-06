// PERM-GRANULAR-1 Step 2.3 — quote cost / margin: seeing (quotes:viewMargin) and changing
// (quotes:editCost) are separate switches. A caller who can see but not change cost gets
// the SEC-1 restore-on-save, exactly like one who can't see it.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_ROLES, hasPermission } from "@/lib/permissions";

const ROOT = join(__dirname, "..", "..");
const actions = readFileSync(join(ROOT, "app/(app)/quotes/actions.ts"), "utf8");

describe("quotes:editCost", () => {
  it.each(ALL_ROLES)("%s: can change quote cost exactly when it could before (edit/create + viewMargin)", (role) => {
    const before =
      (hasPermission(role, "quotes", "edit") || hasPermission(role, "quotes", "create")) &&
      hasPermission(role, "quotes", "viewMargin");
    expect(hasPermission(role, "quotes", "editCost") && hasPermission(role, "quotes", "viewMargin")).toBe(before);
  });

  it("the save restores cost unless the caller holds viewMargin AND editCost", () => {
    const i = actions.indexOf("export async function upsertQuoteAction(");
    const body = actions.slice(i, actions.indexOf("export async function", i + 10));
    expect(body).toContain('const canEditQuoteCost = gates.quoteMargin && (await can("quotes", "editCost"));');
    expect(body).toMatch(/restoreRedactedQuoteFields\(quote, prior, \{\s+quoteMargin: canEditQuoteCost,/);
  });
});

describe("migration 0156", () => {
  const sql = readFileSync(join(ROOT, "supabase/migrations/0156_quote_edit_cost_split.sql"), "utf8");
  it("grants PM quotes:editCost, audited, and checks every cost editor holds it", () => {
    expect(sql).toMatch(/\('ProjectManager', 'quotes', 'editCost'\)/);
    expect(sql.match(/'role_baseline_grant'/g)).toHaveLength(1);
    expect(sql).toContain("RAISE EXCEPTION '0156: quote cost editor without editCost");
  });
  it("removes nothing", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bDELETE FROM|\bUPDATE public\.|\bALTER TABLE\b/);
  });
});

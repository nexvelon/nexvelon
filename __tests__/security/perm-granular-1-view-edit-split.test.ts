// PERM-GRANULAR-1 Step 2 — "viewing and editing are ALWAYS separate switches" (Jay).
//
// Seeing cost-side financial figures used to need financials:edit. They now need a view
// cell: financials:viewCost (company P&L, margin, profitability, business snapshot, HST,
// ITC, T5018, payment totals) or projects:viewCost (project financial summaries, project
// P&L, WIP). financials:edit is for changes only. This file keeps it that way.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ALL_ROLES, hasPermission } from "@/lib/permissions";
import { REPORT_CATALOG } from "@/lib/reports/catalog";
import { WIDGET_META } from "@/lib/dashboard/widgets";
import { BALANCE_METRICS } from "@/lib/api/balance-snapshots";

const ROOT = join(__dirname, "..", "..");

describe("the split keeps every role's abilities", () => {
  it.each(ALL_ROLES)("%s: holds financials:viewCost exactly when it held financials:edit", (role) => {
    expect(hasPermission(role, "financials", "viewCost")).toBe(hasPermission(role, "financials", "edit"));
  });

  it("the project-cost reads moved to projects:viewCost, held by the same roles", () => {
    for (const role of ALL_ROLES) {
      expect(hasPermission(role, "projects", "viewCost")).toBe(hasPermission(role, "financials", "edit"));
    }
  });
});

describe("no read is gated on an edit cell", () => {
  it("report catalog", () => {
    for (const r of Object.values(REPORT_CATALOG)) expect(r.gate.action, r.key).not.toBe("edit");
  });

  it("dashboard tiles", () => {
    for (const w of Object.values(WIDGET_META)) {
      if (w.gate) expect(w.gate.action, w.id).not.toBe("edit");
    }
  });

  it("balance history metrics", () => {
    for (const m of BALANCE_METRICS) expect(m.gate?.action, m.key).not.toBe("edit");
  });

  it("no canSee* / canView* flag in the app is computed from an edit cell", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n)) files.push(p);
      }
    };
    ["app", "components", "lib"].forEach((d) => walk(join(ROOT, d)));
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      const re = /\b(canSee\w*|canView\w*)\s*=\s*[^;\n]*?(?:hasPermission\([^)]*?|can\()\s*"(\w+)",\s*"(edit|create|delete|manage)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) offenders.push(`${f.replace(ROOT + "/", "")}: ${m[1]} ← ${m[2]}:${m[3]}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe("migration 0154", () => {
  const sql = readFileSync(join(ROOT, "supabase/migrations/0154_financials_view_cost_split.sql"), "utf8");
  it("grants Accountant financials:viewCost, audited, and checks no edit holder is left without it", () => {
    expect(sql).toMatch(/\('Accountant', 'financials', 'viewCost'\)/);
    expect(sql).toContain("'role_baseline_grant'");
    expect(sql).toContain("RAISE EXCEPTION '0154: financials:edit without viewCost");
  });
  it("removes nothing", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bDELETE FROM|\bUPDATE public\.|\bALTER TABLE\b/);
  });
});

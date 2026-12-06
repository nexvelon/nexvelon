// DASH-1 — the dashboard shows a person their OWN figures (ownership ∩ site
// scope) unless Jay widens their role. These tests assert the PAYLOAD each
// dashboard action returns, one block per widget in the DASH-1 table.
//
// Fixture: R1 and R2 are Sales Reps who BOTH hold site S1, so every quote and
// project below is site-visible to both of them (RLS is satisfied for both).
// Only ownership separates their numbers.

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { WidgetId } from "@/lib/dashboard/widgets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  me: { id: "r1", role: "SalesRep", status: "Active" } as { id: string; role: string; status: string } | null,
  /** The DB-resolved permission set (role matrix + overrides) for `me`. */
  dbGrants: new Set<string>(),
  dbDenies: new Set<string>(), // per-person denies (deny > grant > role)
  quotes: [] as { id: string; status: string; total: number; ownerId: string }[],
  tables: {} as Record<string, Row[]>,
  calls: [] as string[],
}));
(globalThis as unknown as { __dash1Calls: string[] }).__dash1Calls = h.calls;

// ── the session client: an in-memory table reader honouring the filters used ──
function fakeClient() {
  const from = (table: string) => {
    const preds: ((r: Row) => boolean)[] = [];
    let limit = Infinity;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (preds.push((r) => r[k] === v), q),
      neq: (k: string, v: unknown) => (preds.push((r) => r[k] !== v), q),
      in: (k: string, vs: unknown[]) => (preds.push((r) => vs.includes(r[k])), q),
      not: (k: string) => (preds.push((r) => r[k] != null), q),
      lt: (k: string, v: string) => (preds.push((r) => String(r[k]) < v), q),
      gte: (k: string, v: string) => (preds.push((r) => String(r[k]) >= v), q),
      lte: (k: string, v: string) => (preds.push((r) => String(r[k]) <= v), q),
      // "pm_user_id.eq.X,created_by.eq.X"
      or: (expr: string) => {
        const parts = expr.split(",").map((p) => p.split(".eq."));
        preds.push((r) => parts.some(([k, v]) => r[k] === v));
        return q;
      },
      order: () => q,
      limit: (n: number) => ((limit = n), q),
      then: (res: (v: { data: Row[]; error: null }) => unknown) =>
        Promise.resolve({ data: (h.tables[table] ?? []).filter((r) => preds.every((p) => p(r))).slice(0, limit), error: null }).then(res),
    };
    return q;
  };
  return { from };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/auth/profile", () => ({ getCurrentProfile: async () => h.me }));
vi.mock("@/lib/permissions/resolve", async () => {
  const { hasPermission } = await import("@/lib/permissions");
  return {
    adaptDbRole: (r: string) => r,
    // DB-resolved: the role's static matrix, plus whatever Jay has set in the DB.
    // PERM-ENFORCE-1 — actions now ask can() directly; same answer as getCurrentAuth().can.
    can: async (res: string, act: string) =>
      !!h.me && !h.dbDenies.has(`${res}:${act}`) && (h.dbGrants.has(`${res}:${act}`) || hasPermission(h.me.role as never, res as never, act as never)),
    getCurrentAuth: async () =>
      h.me
        ? {
            profile: h.me,
            role: h.me.role,
            can: (res: string, act: string) =>
              !h.dbDenies.has(`${res}:${act}`) &&
              (h.dbGrants.has(`${res}:${act}`) || hasPermission(h.me!.role as never, res as never, act as never)),
          }
        : { profile: null, role: null, can: () => false },
  };
});
vi.mock("@/lib/permissions/field-redaction", () => ({ resolveFieldGates: async () => ({ inventoryCost: true }) }));
vi.mock("@/lib/api/quotes", () => ({ listQuotes: async () => h.quotes }));

// Company-wide sources: recorded when called, so a test can assert they never run.
const { track } = vi.hoisted(() => ({
  track:
    <T,>(name: string, value: T) =>
    async () => {
      (globalThis as unknown as { __dash1Calls: string[] }).__dash1Calls.push(name);
      return value;
    },
}));
vi.mock("@/lib/api/financials", () => ({
  getRevenueSummary: track("revenue", { total: 999, cashCollected: 888 }),
  getHstNetPosition: track("hst", { totals: { net: 1 }, byOpco: [] }),
  getMonthlyRevenue: track("monthlyRevenue", []),
  ISSUED_STATUSES: ["sent"],
}));
vi.mock("@/lib/api/ar-aging", () => ({ getArAgingSummary: track("ar", { total: 5, overdueTotal: 1 }) }));
vi.mock("@/lib/api/vendor-bills", () => ({ getApSummary: track("ap", { outstanding: 7, overdue: 2 }) }));
vi.mock("@/lib/api/deposits", () => ({ getDepositsHeldTotal: track("deposits", 3) }));
vi.mock("@/lib/api/wip", () => ({ getWipPortfolio: track("wip", { totals: { net: 0, overbilled: 0, underbilled: 0 } }) }));
vi.mock("@/lib/api/project-pnl", () => ({ getPnlPortfolio: track("pnl", []) }));
vi.mock("@/lib/api/products", () => ({
  getInventoryReportData: track("inventoryReport", { valuationByCategory: [] }),
  listProducts: track("products", []),
}));
vi.mock("@/lib/api/subcontractor-compliance", () => ({
  getComplianceRisk: track("compliance", { counts: { expired: 1, expiring_soon: 0, missing_required: 0 } }),
}));
vi.mock("@/lib/api/dispatch-board", () => ({
  getDispatchBoard: track("dispatch", { bookings: [1], unscheduled: [], stats: { techs_out: 0, utilization_pct: 50 } }),
}));
vi.mock("@/lib/api/tech-certifications", () => ({ getExpiringTechCerts: track("certs", [{ state: "expired" }]) }));
vi.mock("@/lib/api/project-bonds", () => ({
  getBondAlerts: async () => [
    { project_id: "p-r1", state: "expired" },
    { project_id: "p-r2", state: "expiring_soon" },
  ],
}));
vi.mock("@/lib/api/warranties", () => ({
  getExpiringWarranties: async () => [{ project_id: "p-r2", state: "expiring_soon" }],
}));
vi.mock("@/lib/api/balance-snapshots", () => ({
  BALANCE_METRICS: [{ key: "ar", gate: { resource: "financials", action: "view" } }],
  getBalanceHistory: track("balanceHistory", []),
  detectSnapshotGaps: async () => ({ missing: [], firstDate: null }),
}));

import {
  getDashboardKpisAction,
  getBalanceDeltasAction,
  getDashboardAlertsAction,
  getRecentActivityAction,
  getQuotesByStatusAction,
  getRevenueTrendAction,
  getTopClientsByRevenueAction,
  getInventoryHealthAction,
} from "@/app/(app)/dashboard/actions";
import { decideBreadth, widgetVisibleAtBreadth, OWN_BREADTH, OWN_FIGURES_NOTE } from "@/lib/dashboard/breadth";
import { WIDGET_IDS, canSeeWidget } from "@/lib/dashboard/widgets";

const as = (id: string, role: string) => {
  h.me = { id, role, status: "Active" };
};
const ok = <T,>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

beforeEach(() => {
  as("r1", "SalesRep");
  h.dbGrants = new Set();
  h.dbDenies = new Set();
  h.calls.length = 0;
  // Both reps hold site S1: everything here is site-visible to both.
  h.quotes = [
    { id: "q1", status: "Draft", total: 100, ownerId: "r1" },
    { id: "q2", status: "Sent", total: 250, ownerId: "r1" },
    { id: "q3", status: "Approved", total: 400, ownerId: "r1" },
    { id: "q4", status: "Sent", total: 1000, ownerId: "r2" },
    { id: "q5", status: "Draft", total: 50, ownerId: "admin" },
  ];
  h.tables = {
    projects: [
      { id: "p-r1", status: "active", contract_value: 5000, pm_user_id: "r1", created_by: "admin" },
      { id: "p-r1b", status: "active", contract_value: 700, pm_user_id: null, created_by: "r1" },
      { id: "p-r2", status: "active", contract_value: 9000, pm_user_id: "r2", created_by: "r2" },
    ],
    activity_log: [
      { id: "a1", entity_type: "quote", action: "create", actor_id: "r1", created_at: "2026-12-04" },
      { id: "a2", entity_type: "quote", action: "update", actor_id: "r2", created_at: "2026-12-04" },
      { id: "a3", entity_type: "site", action: "update", actor_id: "admin", created_at: "2026-12-04" },
    ],
    profiles: [
      { id: "r1", first_name: "Riya", last_name: "Rep", display_name: null, email: "r1@x.co" },
      { id: "r2", first_name: "Sam", last_name: "Rep", display_name: null, email: "r2@x.co" },
    ],
    job_tasks: [
      { id: "t1", title: "T-r1", project_id: "p-r1", due_date: "2020-01-01", status: "todo" },
      { id: "t2", title: "T-r2", project_id: "p-r2", due_date: "2020-01-01", status: "todo" },
    ],
    job_deficiencies: [
      { project_id: "p-r2", status: "open", severity: "safety", due_date: null },
    ],
    schedule_milestones: [],
  };
});

describe("the breadth resolver (one decision for every widget)", () => {
  it("Admin is company-wide; every other role defaults to own figures", () => {
    expect(decideBreadth({ userId: "a", role: "Admin", status: "Active", canViewAll: false })).toEqual({ kind: "company" });
    for (const role of ["SalesRep", "ProjectManager", "Accountant", "Technician", "ViewOnly", "Warehouse", "Subcontractor"]) {
      expect(decideBreadth({ userId: "u", role, status: "Active", canViewAll: false })).toEqual({ kind: "own", userId: "u" });
    }
  });
  it("dashboard:viewAll (set per role or per person in the DB) widens to company-wide", () => {
    expect(decideBreadth({ userId: "u", role: "SalesRep", status: "Active", canViewAll: true })).toEqual({ kind: "company" });
  });
  it("a suspended Admin is not company-wide", () => {
    expect(decideBreadth({ userId: "a", role: "Admin", status: "Suspended", canViewAll: false }).kind).toBe("own");
  });
});

describe("open quotes tile + quotes-by-status: two reps on one site see different numbers", () => {
  it("R1 gets only their own open quotes, and the total is the sum of their records", async () => {
    const k = ok(await getDashboardKpisAction({}));
    expect(k.operational.quotes).toEqual({ open_quotes: 2, open_quotes_value: 350 });
  });
  it("R2 on the same site gets different numbers", async () => {
    as("r2", "SalesRep");
    const k = ok(await getDashboardKpisAction({}));
    expect(k.operational.quotes).toEqual({ open_quotes: 1, open_quotes_value: 1000 });
  });
  it("quotes by status counts only the viewer's quotes", async () => {
    const qs = ok(await getQuotesByStatusAction());
    const total = qs.by_status.reduce((s, x) => s + x.count, 0);
    expect(total).toBe(3);
    expect(qs.by_status.find((x) => x.status === "Approved")).toEqual({ status: "Approved", count: 1, value: 400 });
    expect(qs.open_pipeline_value).toBe(350);
  });
});

describe("active projects tile", () => {
  it("counts projects the viewer manages or created, nothing else", async () => {
    const k = ok(await getDashboardKpisAction({}));
    expect(k.operational.projects).toEqual({ active_projects: 2, active_contract_value: 5700 });
  });
});

describe("recent activity feed", () => {
  it("shows only what the viewer did", async () => {
    const a = ok(await getRecentActivityAction());
    expect(a.items.map((i) => i.id)).toEqual(["a1"]);
  });
});

describe("alerts & worklists", () => {
  it("project alerts cover only the viewer's projects; company-wide blocks aren't sent", async () => {
    const al = ok(await getDashboardAlertsAction());
    expect(al.bond_warranty_alerts).toEqual({ bonds: 1, warranties: 0, expired: 1, expiring_soon: 0 });
    expect(al.overdue_tasks?.count).toBe(1);
    expect(al.overdue_tasks?.items.map((t) => t.title)).toEqual(["T-r1"]);
    expect(al.deficiencies).toEqual({ open: 0, safety_open: 0, projects_affected: 0 }); // the safety one is R2's
    expect(al.compliance_at_risk).toBeNull();
    expect(al.dispatch_today).toBeNull();
    expect(al.tech_cert_alerts).toBeNull();
    expect(h.calls).not.toContain("compliance");
    expect(h.calls).not.toContain("dispatch");
    expect(h.calls).not.toContain("certs");
  });
});

describe("company-wide financial tiles, charts and panels are hidden — never computed, never zeroed", () => {
  it("a Project Manager (financials:view) on own figures gets NO financial block, and none is even queried", async () => {
    as("pm", "ProjectManager");
    const k = ok(await getDashboardKpisAction({ from: "2026-12-01", to: "2026-12-31", compareFrom: "2026-11-01", compareTo: "2026-11-30" }));
    expect(k.financial).toBeNull();
    expect(k.financial_edit).toBeNull();
    for (const src of ["revenue", "ar", "ap", "deposits", "wip", "hst", "pnl"]) expect(h.calls).not.toContain(src);
  });
  it("an Accountant on own figures: same — revenue, cash, AR, AP, deposits, WIP, HST, margin all absent", async () => {
    as("acct", "Accountant");
    // PERM-GRANULAR-1 Step 3 — Accountants are company-wide by default now; this one has
    // been switched back to own figures for the person.
    h.dbDenies.add("records:viewCompany");
    const k = ok(await getDashboardKpisAction({}));
    expect(k.financial).toBeNull();
    expect(k.financial_edit).toBeNull();
  });
  it("balance history (the tiles' deltas) is empty", async () => {
    as("pm", "ProjectManager");
    expect(ok(await getBalanceDeltasAction({ compareTo: null, basis: "x" }))).toEqual({ deltas: {}, missingDays: 0, firstDate: null });
    expect(h.calls).not.toContain("balanceHistory");
  });
  it("revenue trend, top clients and inventory health are refused", async () => {
    as("pm", "ProjectManager");
    for (const r of [await getRevenueTrendAction(), await getTopClientsByRevenueAction(), await getInventoryHealthAction()]) {
      expect(r).toEqual({ ok: false, error: "Company-wide figures aren't on your dashboard." });
    }
    expect(h.calls).not.toContain("monthlyRevenue");
    expect(h.calls).not.toContain("inventoryReport");
  });
  it("those widgets are removed from the page; the own-figure ones stay; quick actions stay", () => {
    const own = { kind: "own" as const, userId: "pm" };
    const shown = WIDGET_IDS.filter((id) => canSeeWidget(id, "ProjectManager") && widgetVisibleAtBreadth(id, own));
    expect(shown.sort()).toEqual(
      (["kpiActiveProjects", "kpiOpenQuotes", "alerts", "quotesByStatus", "activityFeed", "quickActions"] as WidgetId[]).sort()
    );
    // Every widget is classified — a new widget can't slip in unclassified.
    expect(Object.keys(OWN_BREADTH).sort()).toEqual([...WIDGET_IDS].sort());
  });
});

describe("a rep with no records sees zeros, with the explanation", () => {
  it("numbers are 0 (not null/hidden) and the note says what a 0 means", async () => {
    as("new-rep", "SalesRep");
    const k = ok(await getDashboardKpisAction({}));
    expect(k.operational.quotes).toEqual({ open_quotes: 0, open_quotes_value: 0 });
    expect(k.operational.projects).toEqual({ active_projects: 0, active_contract_value: 0 });
    expect(ok(await getRecentActivityAction()).items).toEqual([]);
    expect(OWN_FIGURES_NOTE).toMatch(/A 0 means you have none yet/);
  });
});

describe("Admin is unchanged", () => {
  it("company-wide counts every visible quote and project, and the financial block is present", async () => {
    as("admin", "Admin");
    const k = ok(await getDashboardKpisAction({}));
    expect(k.operational.quotes).toEqual({ open_quotes: 4, open_quotes_value: 1400 });
    expect(k.operational.projects).toEqual({ active_projects: 3, active_contract_value: 14700 });
    expect(k.financial).not.toBeNull();
    expect(ok(await getRecentActivityAction()).items.length).toBe(3);
    const al = ok(await getDashboardAlertsAction());
    expect(al.compliance_at_risk).not.toBeNull();
    const shown = WIDGET_IDS.filter((id) => canSeeWidget(id, "Admin") && widgetVisibleAtBreadth(id, { kind: "company" }));
    expect(shown.length).toBe(WIDGET_IDS.length);
  });
});

describe("widening a role's breadth changes the figures with no code change", () => {
  it("granting records:viewAll in the DB turns R1's own figures into company-wide ones", async () => {
    const before = ok(await getDashboardKpisAction({}));
    expect(before.operational.quotes?.open_quotes).toBe(2);
    h.dbGrants.add("records:viewAll"); // SCOPE-2 level, what Jay ticks in Role Baselines (or a per-user override)
    const after = ok(await getDashboardKpisAction({}));
    expect(after.operational.quotes).toEqual({ open_quotes: 4, open_quotes_value: 1400 });
    expect(ok(await getRecentActivityAction()).items.length).toBe(3);
  });
});

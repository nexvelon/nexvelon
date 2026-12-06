"use server";
import { requireModule } from "@/lib/permissions/module-access";
import { can } from "@/lib/permissions/resolve";

// DASH-1 — the dashboard KPI read action. Gates dashboard:view (base), then
// derives which tiers the caller may see from their permissions and passes them
// to the fan-out. Redaction is server-authoritative: a tier the caller can't see
// is never queried and comes back as a null block (the UI renders "Restricted";
// a real 0 is a number, never blanked).

import {
  getDashboardKpis,
  getDashboardAlerts,
  getRecentActivity,
  getQuotesByStatus,
  getRevenueTrend,
  getTopClientsByRevenue,
  getInventoryHealth,
  type DashboardKpis,
  type DashboardAlerts,
  type RecentActivityItem,
  type QuotesByStatus,
  type TopClientRow,
  type InventoryHealth,
} from "@/lib/api/dashboard";
import type { MonthlyRevenuePoint } from "@/lib/api/financials";
import { getCurrentProfile } from "@/lib/auth/profile";
import { resolveFieldGates } from "@/lib/permissions/field-redaction";
import { businessDateISO } from "@/lib/format";
import { getDashboardBreadth } from "@/lib/dashboard/breadth-server";
import { ownerOf } from "@/lib/dashboard/breadth";
import {
  BALANCE_METRICS,
  getBalanceHistory,
  detectSnapshotGaps,
  type MetricPolarity,
} from "@/lib/api/balance-snapshots";

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export async function getDashboardKpisAction(input: {
  from?: string;
  to?: string;
  // UIDG-6B — prior (comparison) window for the flow-metric deltas.
  compareFrom?: string;
  compareTo?: string;
}): Promise<ActionResult<DashboardKpis>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    if (!(await can("dashboard", "view"))) {
      return { ok: false, error: "You don't have access to the dashboard." };
    }
    // DASH-1 — own figures: company-wide financial totals are never computed
    // (their tiles are hidden for this person); projects and quotes count only
    // what they own.
    const breadth = await getDashboardBreadth();
    if (!breadth) return { ok: false, error: "You're not signed in." };
    const own = breadth.kind === "own";
    const data = await getDashboardKpis({
      from: input.from,
      to: input.to,
      compareFrom: input.compareFrom,
      compareTo: input.compareTo,
      owner: ownerOf(breadth),
      tiers: {
        financialView: !own && (await can("financials", "view")),
        // PERM-GRANULAR-1 Step 2 — seeing cost-side figures is a view switch, not edit.
        financialEdit: !own && (await can("financials", "viewCost")),
        projectCost: !own && (await can("projects", "viewCost")),
        projects: (await can("projects", "view")),
        quotes: (await can("quotes", "view")),
      },
    });
    return { ok: true, data };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return { ok: false, error: message };
  }
}

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : "Unknown error" };
}

// SNAP-1 — period-over-period deltas + trend series for the balance KPIs, computed
// from the daily snapshots. Only metrics the caller may READ are included (a user
// who can't see AR never receives AR history — the same gate as the live figure).
export interface BalanceDelta {
  key: string;
  /** The value at the comparison anchor, or null → not enough history (building). */
  prior: number | null;
  /** Ascending snapshot amounts (for a sparkline once ≥ the minimum). */
  series: number[];
  polarity?: MetricPolarity;
  basis: string;
  buildingHistory: boolean;
}
export interface BalanceDeltasPayload {
  deltas: Record<string, BalanceDelta>;
  /** Missing capture days between the first snapshot and yesterday (honest gap). */
  missingDays: number;
  firstDate: string | null;
}

export async function getBalanceDeltasAction(input: {
  /** The comparison window's end date (the balance's prior anchor); null → none. */
  compareTo: string | null;
  basis: string;
}): Promise<ActionResult<BalanceDeltasPayload>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    if (!(await can("dashboard", "view"))) {
      return { ok: false, error: "You don't have access to the dashboard." };
    }
    // DASH-1 — balances are company-wide totals; at own figures there are none.
    const breadth = await getDashboardBreadth();
    if (!breadth) return { ok: false, error: "You're not signed in." };
    if (breadth.kind === "own") return { ok: true, data: { deltas: {}, missingDays: 0, firstDate: null } };
    // Gate exactly like the live figures — only readable metrics are queried.
    const readable = [];
    for (const m of BALANCE_METRICS) if (await can(m.gate.resource, m.gate.action)) readable.push(m);
    const today = businessDateISO();
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
    const history = await getBalanceHistory(readable.map((m) => m.key), from, today, input.compareTo);

    const deltas: Record<string, BalanceDelta> = {};
    for (const m of readable) {
      const h = history.find((x) => x.key === m.key);
      const prior = h?.priorAt ?? null;
      deltas[m.key] = {
        key: m.key,
        prior,
        series: (h?.points ?? []).map((p) => p.amount),
        polarity: m.polarity,
        basis: input.basis,
        buildingHistory: prior == null,
      };
    }
    const gaps = await detectSnapshotGaps();
    return { ok: true, data: { deltas, missingDays: gaps.missing.length, firstDate: gaps.firstDate } };
  } catch (e) {
    return fail(e);
  }
}

// DASH-2 — the alerts/worklists fan-out. Each block is gated by its own resource
// (compliance→subcontractors:view; bonds/warranty/tasks/deficiencies/milestones
// →projects:view; dispatch→scheduling:view). A missing permission → null block
// (restricted), never fabricated.
export async function getDashboardAlertsAction(): Promise<ActionResult<DashboardAlerts>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    if (!(await can("dashboard", "view"))) {
      return { ok: false, error: "You don't have access to the dashboard." };
    }
    const breadth = await getDashboardBreadth();
    if (!breadth) return { ok: false, error: "You're not signed in." };
    const data = await getDashboardAlerts({
      owner: ownerOf(breadth),
      tiers: {
        subs: (await can("subcontractors", "view")),
        projects: (await can("projects", "view")),
        scheduling: (await can("scheduling", "view")),
      },
    });
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

// Global recent-activity feed — any dashboard viewer (activity is high-level:
// entity type + action + actor, no restricted field values).
export async function getRecentActivityAction(): Promise<
  ActionResult<{ items: RecentActivityItem[] }>
> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    if (!(await can("dashboard", "view"))) {
      return { ok: false, error: "You don't have access to the dashboard." };
    }
    const breadth = await getDashboardBreadth();
    if (!breadth) return { ok: false, error: "You're not signed in." };
    return { ok: true, data: await getRecentActivity({ limit: 15, owner: ownerOf(breadth) }) };
  } catch (e) {
    return fail(e);
  }
}

// Real quotes-by-status breakdown — gated quotes:view.
export async function getQuotesByStatusAction(): Promise<ActionResult<QuotesByStatus>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    if (!(await can("quotes", "view"))) {
      return { ok: false, error: "You don't have permission to view quotes." };
    }
    const breadth = await getDashboardBreadth();
    if (!breadth) return { ok: false, error: "You're not signed in." };
    return { ok: true, data: await getQuotesByStatus(ownerOf(breadth)) };
  } catch (e) {
    return fail(e);
  }
}

// ─── DASH-3 final panels ──────────────────────────────────────────────────────

/** Guard a read behind a resource:action; returns null on OK, else the error.
 *  DASH-1 — these panels are company-wide (revenue trend, top clients, stock), so
 *  they're refused at own-figures breadth; the page doesn't show them either. */
async function gateOr(resource: "financials" | "inventory", action: "view"): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me) return "You're not signed in.";
  if (!(await can(resource, action))) return "Restricted.";
  const breadth = await getDashboardBreadth();
  if (!breadth) return "You're not signed in.";
  if (breadth.kind === "own") return "Company-wide figures aren't on your dashboard.";
  return null;
}

export async function getRevenueTrendAction(): Promise<ActionResult<MonthlyRevenuePoint[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const denied = await gateOr("financials", "view");
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await getRevenueTrend() };
  } catch (e) {
    return fail(e);
  }
}

export async function getTopClientsByRevenueAction(input?: {
  from?: string;
  to?: string;
}): Promise<ActionResult<TopClientRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    // UIDG-9 — the gate is re-checked on every call, so a range-driven refetch
    // never bypasses the financials:view check the initial fetch performed.
    const denied = await gateOr("financials", "view");
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await getTopClientsByRevenue({ limit: 5, from: input?.from, to: input?.to }) };
  } catch (e) {
    return fail(e);
  }
}

export async function getInventoryHealthAction(): Promise<ActionResult<InventoryHealth>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("dashboard"); if (__gate) return __gate; }
  try {
    const denied = await gateOr("inventory", "view");
    if (denied) return { ok: false, error: denied };
    const health = await getInventoryHealth();
    // SEC-1 — stock value by category is cost-derived; strip it from the wire
    // when the caller lacks inventory:viewCost (null, not zeroed §2.8). The
    // dashboard widget renders null categories without a value figure.
    const { inventoryCost } = await resolveFieldGates();
    if (inventoryCost) return { ok: true, data: health };
    return {
      ok: true,
      data: {
        ...health,
        by_category: health.by_category.map((c) => ({ ...c, value: null })),
      },
    };
  } catch (e) {
    return fail(e);
  }
}

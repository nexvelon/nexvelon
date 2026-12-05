// DASH-1 — the ONE decision of how broad a person's dashboard is. Every
// dashboard widget and action asks this; none decides for itself.
//
//   "company" — figures over every record they can see. Active Admins always.
//               Anyone else only at the "all on my sites" records level
//               (records:viewAll, SCOPE-2) or company-wide (records:viewCompany,
//               SCOPE-5), which Jay sets per role (Users &
//               Permissions → Role Baselines) or per person (a user override).
//   "own"     — the default for every non-Admin: only records they own, inside
//               the sites they hold (SCOPE-1). See lib/api/dashboard.ts "Owner".
//
// It reads the DB-resolved permissions (role matrix + overrides), so changing a
// role's breadth takes effect on the next page load with no code change.

import type { WidgetId } from "@/lib/dashboard/widgets";

export type DashboardBreadth = { kind: "company" } | { kind: "own"; userId: string };

export function decideBreadth(input: {
  userId: string;
  role: string;
  status: string;
  canViewAll: boolean;
}): DashboardBreadth {
  if (input.role === "Admin" && input.status === "Active") return { kind: "company" };
  if (input.canViewAll) return { kind: "company" };
  return { kind: "own", userId: input.userId };
}

/** The owner filter a data read uses: null = company-wide. */
export function ownerOf(b: DashboardBreadth): string | null {
  return b.kind === "own" ? b.userId : null;
}

/**
 * What each widget does at own-figures breadth.
 *   "own"    — re-counted over the viewer's own records.
 *   "hidden" — can't be made meaningful per person (a company total, stock, the
 *              whole schedule), so it's removed for them: never zeroed, never
 *              shown restricted (§2.8).
 *   "same"   — carries no business figures (shortcuts), unchanged.
 */
export const OWN_BREADTH: Record<WidgetId, "own" | "hidden" | "same"> = {
  kpiRevenue: "hidden",
  kpiCash: "hidden",
  kpiAr: "hidden",
  kpiAp: "hidden",
  kpiDeposits: "hidden",
  kpiWip: "hidden",
  kpiHst: "hidden",
  kpiMargin: "hidden",
  revenueTrend: "hidden",
  topClients: "hidden",
  inventoryHealth: "hidden",
  techUtilization: "hidden",
  kpiActiveProjects: "own",
  kpiOpenQuotes: "own",
  quotesByStatus: "own",
  activityFeed: "own",
  alerts: "own",
  quickActions: "same",
};

export function widgetVisibleAtBreadth(id: WidgetId, b: DashboardBreadth): boolean {
  return b.kind === "company" || OWN_BREADTH[id] !== "hidden";
}

export const OWN_FIGURES_NOTE =
  "These are your own figures: quotes you own, projects you manage or created, and things you did, on the sites assigned to you. A 0 means you have none yet. Company-wide totals aren't on your dashboard; an Admin can widen it in Users & Permissions.";

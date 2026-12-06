// NAV-1 — the app's modules: one entry per sidebar item, each governed by ONE
// permission (`resource`:view). The sidebar renders from this list filtered by
// the signed-in person's DB-resolved permissions; each module's layout gates its
// pages with the same entry. Nothing here says which ROLE sees what — that lives
// only in the permission matrix, which Jay edits in Users & Permissions.

import type { Resource } from "@/lib/permissions";

export interface AppModule {
  /** Route prefix; every page under it belongs to this module. */
  href: string;
  label: string;
  resource: Resource;
}

export const APP_MODULES: AppModule[] = [
  { href: "/dashboard", label: "Dashboard", resource: "dashboard" },
  { href: "/quotes", label: "Quotes", resource: "quotes" },
  { href: "/projects", label: "Projects", resource: "projects" },
  { href: "/clients", label: "Clients", resource: "clients" },
  // PERM-GRANULAR-1 Step 3a — Sites has its own view switch (was clients:view), so a
  // role can see sites without clients (Jay: Warehouse).
  { href: "/sites", label: "Sites", resource: "sites" },
  { href: "/devices", label: "Devices", resource: "devices" },
  { href: "/inventory", label: "Inventory", resource: "inventory" },
  { href: "/vendors", label: "Vendors", resource: "vendors" },
  { href: "/subcontractors", label: "Subcontractors", resource: "subcontractors" },
  { href: "/purchase-orders", label: "Purchase Orders", resource: "purchaseOrders" },
  { href: "/rmas", label: "Returns / RMAs", resource: "rmas" },
  { href: "/scheduling", label: "Scheduling", resource: "scheduling" },
  { href: "/contracts", label: "Service Contracts", resource: "clients" },
  { href: "/invoices", label: "Invoices", resource: "financials" },
  { href: "/financials", label: "Financials", resource: "financials" },
  { href: "/reports", label: "Reports", resource: "reports" },
  { href: "/activity", label: "Activity", resource: "activity" },
  { href: "/users", label: "Users & Permissions", resource: "users" },
  { href: "/settings", label: "Settings", resource: "settings" },
];

export function moduleFor(href: string): AppModule {
  const m = APP_MODULES.find((x) => x.href === href);
  if (!m) throw new Error(`NAV-1: no module registered for ${href}`);
  return m;
}

/**
 * The one visibility rule, shared by sidebar and page gate. An Active Admin sees
 * every module regardless of the matrix (Jay is never locked out); anyone else
 * needs `resource:view` in their resolved permissions.
 */
export function canSeeModule(
  m: AppModule,
  who: { role: string | null | undefined; status?: string | null },
  hasView: (resource: Resource) => boolean
): boolean {
  if (who.role === "Admin" && (who.status ?? "Active") === "Active") return true;
  return hasView(m.resource);
}

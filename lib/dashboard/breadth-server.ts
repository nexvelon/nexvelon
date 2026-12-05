import "server-only";
import { cache } from "react";
import { getCurrentAuth } from "@/lib/permissions/resolve";
import { decideBreadth, type DashboardBreadth } from "@/lib/dashboard/breadth";

/** The signed-in person's dashboard breadth, resolved once per request. null = signed out. */
export const getDashboardBreadth = cache(async (): Promise<DashboardBreadth | null> => {
  const auth = await getCurrentAuth();
  if (!auth.profile) return null;
  return decideBreadth({
    userId: auth.profile.id,
    role: auth.profile.role,
    status: auth.profile.status,
    // SCOPE-2 — the same records level every list uses (records:viewAll), so the
    // dashboard and the lists can't disagree about whose records count.
    // SCOPE-5 — company-wide is broader still, so it counts too.
    canViewAll: auth.can("records", "viewAll") || auth.can("records", "viewCompany"),
  });
});

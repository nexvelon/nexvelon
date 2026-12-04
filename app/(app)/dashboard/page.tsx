// UIDG-8 — the dashboard is now layout-driven. This SERVER component resolves the
// caller's layout (user → org → built-in), drops widgets they can't see and
// reflows, then hands the client the resolved order — so the correct layout paints
// on first byte with no flash and no client-side reshuffle, and a hidden widget
// never reaches the browser.

import { getCurrentProfile } from "@/lib/auth/profile";
import { adaptDbRole } from "@/lib/permissions/resolve";
import { hasPermission } from "@/lib/permissions";
import { resolveDashboardLayout } from "@/lib/api/dashboard-layout";
import { WIDGET_IDS, canSeeWidget } from "@/lib/dashboard/widgets";
import { DashboardClient } from "@/components/dashboard/DashboardClient";
import { captureIfMissing } from "@/lib/api/balance-snapshots";
import { getDashboardBreadth } from "@/lib/dashboard/breadth-server";
import { OWN_FIGURES_NOTE, widgetVisibleAtBreadth } from "@/lib/dashboard/breadth";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  // SNAP-1 — best-effort lazy capture of today's balances (the fallback when no
  // cron is wired). Never throws; a failure is logged and the gap stays visible.
  await captureIfMissing();

  const me = await getCurrentProfile();
  const role = me ? adaptDbRole(me.role) : null;

  const layout = await resolveDashboardLayout(me?.id ?? null, role);
  // DASH-1 — at own-figures breadth, company-wide widgets are removed outright
  // (from the layout AND the catalog): never zeroed, never shown restricted.
  const breadth = await getDashboardBreadth();
  const visibleWidgetIds =
    role && breadth
      ? WIDGET_IDS.filter((id) => canSeeWidget(id, role) && widgetVisibleAtBreadth(id, breadth))
      : [];
  const visible = new Set(visibleWidgetIds);
  const canManageOrg = role ? hasPermission(role, "settings", "manage") : false;

  return (
    <DashboardClient
      initialLayout={layout.widgets.filter((w) => visible.has(w.id))}
      visibleWidgetIds={visibleWidgetIds}
      canManageOrg={canManageOrg}
      scopeNote={breadth?.kind === "own" ? OWN_FIGURES_NOTE : null}
    />
  );
}

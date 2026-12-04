"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_ITEMS } from "./nav-config";
import { useRole, resolveClientPermission } from "@/lib/role-context";
import { useAuth } from "@/components/auth/AuthProvider";
import { canSeeModule } from "@/lib/nav/modules";
import type { Resource } from "@/lib/permissions";
import { getComplianceRiskAction } from "@/app/(app)/subcontractors/actions";

// SUB-3 — the compliance at-risk count that badges the Subcontractors nav item
// so lapsed/missing docs find the operator without navigating. Fetched ONCE on
// mount (the sidebar lives in the persistent app layout, so this fires per page
// load, not per route). `severe` = any expired or missing required doc → red;
// otherwise amber (expiring only). Hidden at zero.
interface SubRisk {
  count: number;
  severe: boolean;
}

export function Sidebar() {
  const pathname = usePathname();
  const { role, permissionSet } = useRole();
  const { profile } = useAuth();
  const [subRisk, setSubRisk] = useState<SubRisk | null>(null);

  // NAV-1 — the sidebar renders FROM the permission matrix as it stands in the
  // database (role baseline + this person's overrides), so a change Jay makes in
  // Users & Permissions shows up here with no code change. A module without
  // permission is absent — not greyed out.
  const who = { role: profile?.role ?? role, status: profile?.status ?? "Active" };
  const hasView = (r: Resource) => resolveClientPermission(role, r, "view", permissionSet);
  const items = NAV_ITEMS.filter((item) => canSeeModule(item, who, hasView));

  const canViewSubs = items.some((i) => i.href === "/subcontractors");
  useEffect(() => {
    if (!canViewSubs) {
      setSubRisk(null);
      return;
    }
    let live = true;
    getComplianceRiskAction().then((res) => {
      if (!live || !res.ok) return;
      const { expired, missing_required, expiring_soon } = res.data.counts;
      const count = expired + missing_required + expiring_soon;
      setSubRisk({ count, severe: expired + missing_required > 0 });
    });
    return () => {
      live = false;
    };
  }, [canViewSubs]);

  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 flex w-52 flex-col border-r"
      style={{
        background: "var(--brand-primary)",
        borderColor: "var(--brand-sidebar-border)",
      }}
    >
      {/* Logo block — bracketed seal + serif wordmark */}
      <div
        className="flex h-20 items-center gap-3 border-b px-5"
        style={{ borderColor: "var(--brand-sidebar-border)" }}
      >
        <Link href="/dashboard" className="flex items-center gap-3">
          <span
            className="flex h-9 w-9 items-center justify-center font-serif text-base font-semibold"
            style={{
              border: "1px solid var(--brand-accent)",
              color: "var(--brand-accent)",
            }}
            aria-hidden
          >
            N
          </span>
          <span
            className="font-serif text-[15px] tracking-[0.32em] text-white"
            style={{ fontWeight: 500 }}
          >
            NEXVELON
          </span>
        </Link>
      </div>

      {/* Operations sub-nav header — not rendered over an empty section. */}
      {items.length > 0 && (
      <p
        className="px-5 pt-5 pb-3 text-[10px] font-semibold tracking-[0.32em] uppercase"
        style={{ color: "var(--brand-accent-soft)" }}
      >
        ── Operations
      </p>
      )}

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5">
        {items.map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(item.href + "/");
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "group relative flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-[13px] transition-colors"
              )}
              style={{
                color: isActive ? "#FFFFFF" : "rgba(245,241,232,0.7)",
                background: isActive
                  ? "var(--brand-sidebar-accent)"
                  : "transparent",
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  e.currentTarget.style.color = "rgba(245,241,232,0.95)";
                  e.currentTarget.style.background = "rgba(255,255,255,0.04)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  e.currentTarget.style.color = "rgba(245,241,232,0.7)";
                  e.currentTarget.style.background = "transparent";
                }
              }}
            >
              {isActive && (
                <span
                  className="absolute inset-y-1 left-0 w-[3px]"
                  style={{ background: "var(--brand-accent)" }}
                />
              )}
              <Icon
                className="h-4 w-4 shrink-0"
                style={{
                  color: isActive
                    ? "var(--brand-accent)"
                    : "rgba(245,241,232,0.55)",
                }}
              />
              <span className="flex-1">{item.label}</span>
              {item.href === "/subcontractors" && subRisk && subRisk.count > 0 && (
                <span
                  className="rounded-sm px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white"
                  style={{
                    background: subRisk.severe
                      ? "var(--destructive)"
                      : "var(--brand-accent)",
                  }}
                  title={
                    subRisk.severe
                      ? `${subRisk.count} subcontractor${subRisk.count === 1 ? "" : "s"} with expired or missing required documents`
                      : `${subRisk.count} subcontractor${subRisk.count === 1 ? "" : "s"} with documents expiring soon`
                  }
                  aria-label={`${subRisk.count} subcontractors at compliance risk`}
                >
                  {subRisk.count}
                </span>
              )}
              {item.count !== undefined && (
                <span
                  className="rounded-sm px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums"
                  style={{
                    background: isActive
                      ? "rgba(184,146,75,0.2)"
                      : "rgba(245,241,232,0.08)",
                    color: isActive
                      ? "var(--brand-accent)"
                      : "rgba(245,241,232,0.7)",
                  }}
                >
                  {item.count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

    </aside>
  );
}

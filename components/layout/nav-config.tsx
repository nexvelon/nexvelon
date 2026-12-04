import {
  BarChart3,
  Boxes,
  Building2,
  Calendar,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Receipt,
  Settings,
  ShoppingCart,
  Truck,
  HardHat,
  Undo2,
  UserCog,
  Users,
  Activity,
  Repeat,
  Cctv,
  type LucideIcon,
} from "lucide-react";
import type { Resource } from "@/lib/permissions";

import { APP_MODULES } from "@/lib/nav/modules";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  resource: Resource;
  /** Optional count chip (none wired today — see git history for why). */
  count?: number;
}

// NAV-1 — icons only; the list, labels and governing permission come from
// lib/nav/modules.ts so the sidebar and the page gate can't disagree.
const ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/quotes": FileText,
  "/projects": FolderKanban,
  "/clients": Users,
  "/sites": Building2,
  "/devices": Cctv,
  "/inventory": Boxes,
  "/vendors": Truck,
  "/subcontractors": HardHat,
  "/purchase-orders": ShoppingCart,
  "/rmas": Undo2,
  "/scheduling": Calendar,
  "/contracts": Repeat,
  "/invoices": FileSpreadsheet,
  "/financials": Receipt,
  "/reports": BarChart3,
  "/activity": Activity,
  "/users": UserCog,
  "/settings": Settings,
};

export const NAV_ITEMS: NavItem[] = APP_MODULES.map((m) => ({ ...m, icon: ICONS[m.href] }));

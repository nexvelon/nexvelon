// NAV-1 — the sidebar renders FROM the permission matrix; a module someone can't
// use is absent (not greyed); an empty section has no heading; reaching a
// module's URL directly shows a named "no access" page instead of the module.

import { render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  role: "SalesRep" as string,
  profileRole: "SalesRep" as string,
  /** The DB-resolved permission set (role matrix + overrides); null = not loaded. */
  set: null as Set<string> | null,
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/lib/role-context", async (orig) => ({
  ...(await orig<typeof import("@/lib/role-context")>()),
  useRole: () => ({ role: h.role, grants: new Set(), permissionSet: h.set }),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ profile: { role: h.profileRole, status: "Active" } }),
}));
vi.mock("@/app/(app)/subcontractors/actions", () => ({
  getComplianceRiskAction: async () => ({ ok: true, data: { counts: { expired: 0, missing_required: 0, expiring_soon: 0 } } }),
}));
vi.mock("@/lib/permissions/resolve", () => ({
  getCurrentAuth: async () => ({
    profile: { id: "u", role: h.profileRole, status: "Active" },
    role: h.role,
    can: (r: string, a: string) => !!h.set?.has(`${r}:${a}`),
  }),
}));

import { Sidebar } from "@/components/layout/Sidebar";
import { ModuleGate } from "@/components/nav/ModuleGate";
import { APP_MODULES } from "@/lib/nav/modules";
import { buildGrantedMatrix } from "@/lib/permissions/seed-matrix";

const JAYS_LIST = ["Devices", "Vendors", "Subcontractors", "Purchase Orders", "Returns / RMAs", "Reports", "Activity"];
const seeded = (role: string) => new Set(buildGrantedMatrix().get(role as never) ?? []);
const navLabels = () => within(screen.getByRole("navigation")).queryAllByRole("link").map((a) => a.textContent?.trim());

beforeEach(() => {
  h.role = "SalesRep";
  h.profileRole = "SalesRep";
  h.set = seeded("SalesRep");
});

describe("sidebar", () => {
  it("a Sales Rep's sidebar has none of the seven modules — absent, not greyed", () => {
    render(<Sidebar />);
    const labels = navLabels();
    for (const l of JAYS_LIST) expect(labels).not.toContain(l);
    for (const l of JAYS_LIST) expect(screen.queryByText(l)).toBeNull(); // no greyed row either
    expect(labels).toEqual(["Dashboard", "Quotes", "Projects", "Clients", "Sites", "Inventory", "Scheduling", "Service Contracts"]);
  });

  it("an Admin's sidebar has every module", () => {
    h.role = "Admin";
    h.profileRole = "Admin";
    h.set = seeded("Admin");
    render(<Sidebar />);
    expect(navLabels()).toEqual(APP_MODULES.map((m) => m.label));
  });

  it("an Active Admin still sees everything even if the matrix were emptied (never locked out)", () => {
    h.role = "Admin";
    h.profileRole = "Admin";
    h.set = new Set();
    render(<Sidebar />);
    expect(navLabels()).toHaveLength(APP_MODULES.length);
  });

  it("granting a permission makes the entry appear — no code change", () => {
    const { unmount } = render(<Sidebar />);
    expect(navLabels()).not.toContain("Vendors");
    unmount();
    h.set = new Set([...seeded("SalesRep"), "vendors:view"]); // what Jay ticks in Users & Permissions
    render(<Sidebar />);
    expect(navLabels()).toContain("Vendors");
  });

  it("removing a permission removes the entry", () => {
    h.set = new Set([...seeded("SalesRep")].filter((k) => k !== "inventory:view"));
    render(<Sidebar />);
    expect(navLabels()).not.toContain("Inventory");
  });

  it("no empty section heading when nothing is visible", () => {
    h.set = new Set();
    render(<Sidebar />);
    expect(screen.queryByText(/Operations/)).toBeNull();
    expect(navLabels()).toEqual([]);
  });
});

describe("reaching a module directly", () => {
  it("a Sales Rep at /vendors gets the access page naming the module, and the page never renders", async () => {
    const page = vi.fn(() => <p>vendor data</p>);
    const Page = page as unknown as () => React.ReactElement;
    render(await ModuleGate({ href: "/vendors", children: <Page /> }));
    expect(screen.getByRole("alert").textContent).toMatch(/You don't have access to Vendors\./);
    expect(screen.getByText(/Ask your administrator/)).toBeTruthy();
    expect(screen.queryByText("vendor data")).toBeNull();
    expect(page).not.toHaveBeenCalled();
  });

  it("every one of the seven is refused the same way", async () => {
    for (const href of ["/devices", "/vendors", "/subcontractors", "/purchase-orders", "/rmas", "/reports", "/activity"]) {
      const { unmount } = render(await ModuleGate({ href, children: <p>data</p> }));
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.queryByText("data")).toBeNull();
      unmount();
    }
  });

  it("a permitted module renders its page", async () => {
    render(await ModuleGate({ href: "/quotes", children: <p>quote list</p> }));
    expect(screen.getByText("quote list")).toBeTruthy();
  });

  it("granting the permission lets the page through — no code change", async () => {
    h.set = new Set([...seeded("SalesRep"), "vendors:view"]);
    render(await ModuleGate({ href: "/vendors", children: <p>vendor data</p> }));
    expect(screen.getByText("vendor data")).toBeTruthy();
  });

  it("Admin reaches everything", async () => {
    h.role = "Admin";
    h.profileRole = "Admin";
    h.set = seeded("Admin");
    for (const m of APP_MODULES) {
      const { unmount } = render(await ModuleGate({ href: m.href, children: <p>ok</p> }));
      expect(screen.getByText("ok")).toBeTruthy();
      unmount();
    }
  });
});

describe("guard: every module's folder is gated by its own entry", () => {
  it("each app/(app)/<module>/layout.tsx wraps its pages in ModuleGate for that href", () => {
    for (const m of APP_MODULES) {
      const p = join(process.cwd(), "app/(app)", m.href.slice(1), "layout.tsx");
      expect(existsSync(p), p).toBe(true);
      expect(readFileSync(p, "utf8"), p).toContain(`<ModuleGate href="${m.href}">`);
    }
  });
});

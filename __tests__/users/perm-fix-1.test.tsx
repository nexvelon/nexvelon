// PERM-FIX-1 — the Users & Permissions page faults Jay hit:
//   1. Edit on a role card did nothing (it only showed a toast);
//   2. every role read "0 users assigned" (it counted an emptied mock list);
//   3. the invite dialog's roles disagreed with the Roles tab and greyed out real
//      roles as "Coming in Session B".
// Plus the sweep: Duplicate reported "Cloned" while doing nothing, the header
// "Audit log" button had no handler, and the Roles/Matrix tabs showed a static
// catalog instead of the enforced matrix.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { DbProfile } from "@/lib/types/database";

const h = vi.hoisted(() => ({
  matrix: {} as Record<string, string[]>,
  setRoleBaselineAction: vi.fn(async () => ({ ok: true, data: { ok: true } })),
  inviteUserAdmin: vi.fn(async () => ({ user_id: "new-1", email: "x@example.com" })),
  admin: true,
}));

vi.mock("@/app/(app)/users/role-permission-actions", () => ({
  getRoleMatrixAction: async () => ({ ok: true, data: h.matrix }),
  setRoleBaselineAction: h.setRoleBaselineAction,
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "me", name: "Jay Shah", role: "Admin" } }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

// Server-action dependencies (inviteUserAction).
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions/resolve", () => ({
  requireAdmin: async () => (h.admin ? { ok: true, profile: { id: "me" } } : { ok: false, error: "Admin access required." }),
}));
vi.mock("@/lib/api/users", () => ({
  inviteUserAdmin: h.inviteUserAdmin,
  reactivateUserAdmin: vi.fn(),
  suspendUserAdmin: vi.fn(),
  terminateUserAdmin: vi.fn(),
}));
vi.mock("@/lib/api/user-grants", () => ({ setGrant: vi.fn() }));
vi.mock("@/lib/auth/audit", () => ({ writeAuditLog: vi.fn(async () => {}) }));
vi.mock("@/lib/auth/request-info", () => ({ getRequestInfo: async () => ({ ip: null, userAgent: null }) }));

import { RolesTab } from "@/components/modules/users/Tabs";
import { RoleBaselineEditor } from "@/components/modules/users/RoleBaselineEditor";
import UsersView from "@/app/(app)/users/UsersView";
import { inviteUserAction } from "@/app/(app)/users/actions";
import { ALL_ROLES, ALL_RESOURCES, ALL_ACTIONS, isApplicableCell } from "@/lib/permissions";
import {
  INVITABLE_ROLES,
  NAME_ONLY_ROLES,
  REAL_ROLES,
  countUsersByRole,
  aliasHoldersByRole,
} from "@/lib/permissions/roles";

function profile(id: string, role: DbProfile["role"], status: DbProfile["status"] = "Active"): DbProfile {
  return {
    id,
    email: `${id}@nexvelonglobal.com`,
    first_name: id,
    last_name: "Test",
    display_name: null,
    role,
    status,
    department: null,
    mfa_enrolled: false,
    last_login_at: null,
    created_at: "2026-12-01T00:00:00Z",
  } as unknown as DbProfile;
}

// The live directory today: Jay (Admin) and one Sales Rep.
const LIVE = [profile("jay", "Admin"), profile("rep", "SalesRep")];

beforeEach(() => {
  // The enforced matrix as seeded: Admin has every cell, Sales Rep a handful.
  // Only cells that apply (the 0159 stock switches are Inventory-only).
  const all = ALL_RESOURCES.flatMap((r) => ALL_ACTIONS.filter((a) => isApplicableCell(r, a)).map((a) => `${r}:${a}`));
  h.matrix = Object.fromEntries(ALL_ROLES.map((r) => [r, r === "Admin" ? all : r === "SalesRep" ? all.slice(0, 12) : []]));
  h.setRoleBaselineAction.mockClear();
  h.inviteUserAdmin.mockClear();
  h.admin = true;
});

describe("user counts come from real profiles", () => {
  it("is non-zero for a role a user holds (this was 0 for every role)", () => {
    const c = countUsersByRole(LIVE);
    expect(c.Admin).toBe(1);
    expect(c.SalesRep).toBe(1);
    expect(c.ProjectManager).toBe(0);
  });

  it("counts a name-only role under the role whose permissions it gets, and says so", () => {
    const people = [...LIVE, profile("lt", "LeadTechnician"), profile("tech", "Technician"), profile("disp", "Dispatcher")];
    const c = countUsersByRole(people);
    expect(c.Technician).toBe(2);
    expect(c.ProjectManager).toBe(1);
    expect(aliasHoldersByRole(people)).toEqual({
      Technician: [{ label: "Lead Technician", count: 1 }],
      ProjectManager: [{ label: "Dispatcher", count: 1 }],
    });
  });

  it("doesn't count terminated users (they hold no access)", () => {
    expect(countUsersByRole([profile("gone", "Admin", "Terminated")]).Admin).toBe(0);
  });

  it("the Roles tab renders the real counts", async () => {
    render(<RolesTab realUsers={LIVE} onEdit={() => {}} />);
    const admin = (await screen.findByRole("heading", { name: "Admin" })).closest("div[class*='border-t-2']") as HTMLElement;
    expect(within(admin).getByText(/1 user assigned/)).toBeTruthy();
    const pm = screen.getByRole("heading", { name: "Project Manager" }).closest("div[class*='border-t-2']") as HTMLElement;
    expect(within(pm).getByText(/0 users assigned/)).toBeTruthy();
  });
});

describe("one role list", () => {
  it("the invite list is exactly the real roles, which are exactly the enforced matrix's roles", () => {
    expect(INVITABLE_ROLES.map((r) => r.value)).toEqual([...ALL_ROLES]);
    expect([...REAL_ROLES]).toEqual([...ALL_ROLES]);
  });

  it("the Roles tab shows the same roles, in the same order", async () => {
    render(<RolesTab realUsers={LIVE} onEdit={() => {}} />);
    await screen.findAllByText(/of 218 permissions granted/);
    const headings = screen.getAllByRole("heading", { level: 3 }).map((e) => e.textContent);
    expect(headings.slice(0, REAL_ROLES.length)).toEqual(INVITABLE_ROLES.map((r) => r.label));
  });

  it("no role is offered with a meaningless 'Coming in Session' hint", () => {
    for (const r of INVITABLE_ROLES) expect(r.description).not.toMatch(/coming|session/i);
  });

  it("the invite action accepts every real role, Project Manager included", async () => {
    for (const r of INVITABLE_ROLES) {
      const res = await inviteUserAction({ email: `a-${r.value}@example.com`, first_name: "A", last_name: "B", role: r.value });
      expect(res.ok, r.value).toBe(true);
    }
    expect(h.inviteUserAdmin).toHaveBeenCalledTimes(REAL_ROLES.length);
    expect(h.inviteUserAdmin).toHaveBeenCalledWith(expect.objectContaining({ role: "ProjectManager" }));
  });

  it("refuses the roles that exist only as names, with a reason, and invites nobody", async () => {
    for (const a of NAME_ONLY_ROLES) {
      const res = await inviteUserAction({ email: "x@example.com", first_name: "A", last_name: "B", role: a.value });
      expect(res).toEqual({ ok: false, error: expect.stringMatching(/no permissions of its own/) });
    }
    expect(h.inviteUserAdmin).not.toHaveBeenCalled();
  });
});

describe("Roles tab shows the enforced matrix and real controls only", () => {
  it("permission counts come from the enforced matrix, not the old 78-item catalog", async () => {
    render(<RolesTab realUsers={LIVE} onEdit={() => {}} />);
    expect(await screen.findByText("218 of 218 permissions granted")).toBeTruthy();
    expect(screen.getByText("12 of 218 permissions granted")).toBeTruthy();
    expect(screen.queryByText(/\/ 78/)).toBeNull();
  });

  it("has no Duplicate button (it reported 'Cloned' and did nothing)", () => {
    render(<RolesTab realUsers={LIVE} onEdit={() => {}} />);
    expect(screen.queryByRole("button", { name: /duplicate/i })).toBeNull();
  });

  it("Edit is bound: it hands the role to the editor", async () => {
    const onEdit = vi.fn();
    render(<RolesTab realUsers={LIVE} onEdit={onEdit} />);
    const pm = screen.getByRole("heading", { name: "Project Manager" }).closest("div[class*='border-t-2']") as HTMLElement;
    await userEvent.click(within(pm).getByRole("button", { name: /edit/i }));
    expect(onEdit).toHaveBeenCalledWith("ProjectManager");
  });
});

describe("Edit opens the real role editor, which saves", () => {
  it("Edit on a role card switches to Role Baselines with that role selected", async () => {
    render(<UsersView realUsers={LIVE} auditEvents={[]} grantsByUser={{}} />);
    await userEvent.click(screen.getByRole("button", { name: "Roles" }));
    const acc = (await screen.findByRole("heading", { name: "Accountant" })).closest("div[class*='border-t-2']") as HTMLElement;
    await userEvent.click(within(acc).getByRole("button", { name: /edit/i }));
    // The baseline editor is open on Accountant (its description is shown).
    expect(await screen.findByText(/Full visibility incl. margin; read-only on quotes./)).toBeTruthy();
    expect(screen.getByText(/Editing a role changes it for EVERY user/)).toBeTruthy();
  });

  it("toggling a cell in the editor saves through the audited server action for that role", async () => {
    render(<RoleBaselineEditor role="ProjectManager" />);
    const cell = await screen.findByTitle("quotes:view");
    await userEvent.click(cell);
    expect(h.setRoleBaselineAction).toHaveBeenCalledWith({
      role: "ProjectManager",
      resource: "quotes",
      action: "view",
      granted: true,
    });
  });
});

describe("header", () => {
  it("'Audit log' opens the Activity Log tab (it had no handler)", async () => {
    render(<UsersView realUsers={LIVE} auditEvents={[]} grantsByUser={{}} />);
    await userEvent.click(screen.getByRole("button", { name: "Audit log" }));
    expect(await screen.findByText("No audit events recorded yet.")).toBeTruthy();
  });

  it("counts active users as active, not active + invited", () => {
    render(<UsersView realUsers={[...LIVE, profile("new", "SalesRep", "Invited")]} auditEvents={[]} grantsByUser={{}} />);
    expect(screen.getByText("2 active · 1 pending")).toBeTruthy();
  });
});

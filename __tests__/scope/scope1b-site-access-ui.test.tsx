// SCOPE-1B — the "Who can see this site" control as Jay uses it: pick several,
// see chips, grant once; granted entries are labelled, not hidden; a role row
// shows its reach; a redundant person is flagged at selection.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  grantMany: vi.fn(async (input: { entries: unknown[] }) => ({ ok: true, data: { granted: input.entries.length } })),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/(app)/sites/[id]/access-actions", () => ({
  listSiteAccessAction: async () => ({
    ok: true,
    data: {
      rows: [
        { id: "a1", userId: "admin", role: null, label: "Jay Shah", createdAt: "2026-12-03" },
        { id: "a2", userId: null, role: "Technician", label: "Technician", createdAt: "2026-12-03" },
      ],
      users: [
        { id: "rep1", label: "Riya Rep", role: "SalesRep", roleLabel: "Sales Rep" },
        { id: "pm1", label: "Pat Manager", role: "ProjectManager", roleLabel: "Project Manager" },
        { id: "tech1", label: "Toni Tech", role: "Technician", roleLabel: "Technician" },
      ],
      roles: [
        { value: "SalesRep", label: "Sales Rep", count: 2 },
        { value: "ProjectManager", label: "Project Manager", count: 1 },
        { value: "Technician", label: "Technician", count: 3 },
      ],
    },
  }),
  grantSiteAccessManyAction: h.grantMany,
  revokeSiteAccessAction: vi.fn(),
}));

import { SiteAccessSection } from "@/components/scope/SiteAccessSection";

beforeEach(() => {
  h.grantMany.mockClear();
});

describe("Who can see this site — several at once", () => {
  it("selects a person and a role, shows them as chips, and grants both in ONE call", async () => {
    render(<SiteAccessSection siteId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Select Riya Rep" }));
    await userEvent.click(screen.getByRole("button", { name: "Select Everyone with the Project Manager role" }));
    const chips = screen.getByLabelText("Chosen to grant");
    expect(within(chips).getByText("Riya Rep")).toBeTruthy();
    expect(within(chips).getByText("Everyone with the Project Manager role")).toBeTruthy();
    // a chip can be removed before granting
    await userEvent.click(within(chips).getByRole("button", { name: "Remove Riya Rep" }));
    expect(within(chips).queryByText("Riya Rep")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Select Riya Rep" }));
    await userEvent.click(screen.getByRole("button", { name: "Grant access (2)" }));
    expect(h.grantMany).toHaveBeenCalledTimes(1);
    expect(h.grantMany).toHaveBeenCalledWith({
      siteId: "s1",
      entries: [
        { kind: "role", id: "ProjectManager" },
        { kind: "user", id: "rep1" }, // removed, then picked again → last
      ],
    });
  });

  it("search filters both groups", async () => {
    render(<SiteAccessSection siteId="s1" />);
    await screen.findByRole("button", { name: "Select Riya Rep" });
    await userEvent.type(screen.getByRole("textbox", { name: /search people & roles/i }), "manager");
    const people = screen.getByRole("group", { name: "People" });
    const roles = screen.getByRole("group", { name: "Roles" });
    expect(within(people).getByText("Pat Manager")).toBeTruthy();
    expect(within(people).queryByText("Riya Rep")).toBeNull();
    expect(within(roles).getByText("Everyone with the Project Manager role")).toBeTruthy();
    expect(within(roles).queryByText("Everyone with the Sales Rep role")).toBeNull();
  });

  it("an already-granted role is shown as granted, not selectable", async () => {
    render(<SiteAccessSection siteId="s1" />);
    const roles = await screen.findByRole("group", { name: "Roles" });
    const techRow = within(roles).getByText("Everyone with the Technician role").closest("div.flex") as HTMLElement;
    expect(within(techRow).getByText("Already granted")).toBeTruthy();
    expect(within(techRow).queryByRole("button")).toBeNull();
  });

  it("a granted role row shows how many people it covers today", async () => {
    render(<SiteAccessSection siteId="s1" />);
    const list = await screen.findByRole("list", { name: "Granted access" });
    expect(within(list).getByText(/Everyone with the Technician role/).textContent).toMatch(/· 3 people/);
  });

  it("a person already covered by a role says so at selection, and can still be picked", async () => {
    render(<SiteAccessSection siteId="s1" />);
    const people = await screen.findByRole("group", { name: "People" });
    expect(within(people).getByText(/Technician · already covered by the Technician role/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Select Toni Tech" }));
    const chips = screen.getByLabelText("Chosen to grant");
    expect(within(chips).getByText(/already covered by the Technician role/)).toBeTruthy();
  });
});

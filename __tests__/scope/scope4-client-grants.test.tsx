// SCOPE-4 — a client belongs to the company, not its creator.
//
// The row-level behaviour is proven against the real database by
// supabase/tests/scope4_client_grants_check.sql (35 checks, rolled back): a rep creates a
// client and sees it at once; an Admin removes the grant and, with no site under it, the
// rep loses it; with a site still held they keep it; removing both takes it away; the 4
// existing clients stay Admin-only; a removed site grant is not re-granted; a rep can't
// write client_assignments at all. These tests cover the app side and guard the SQL.

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  admin: true,
  inserted: [] as unknown[],
  deleted: [] as unknown[],
  audit: [] as { type: string; id: string; changes: Record<string, unknown> }[],
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/permissions/resolve", () => ({
  requireAdmin: async () => (h.admin ? { ok: true, profile: { id: "jay" } } : { ok: false, error: "Admin access required." }),
}));
vi.mock("@/lib/api/activity-log", () => ({
  logActivity: vi.fn(async (type: string, id: string, _a: string, changes: Record<string, unknown>) => {
    h.audit.push({ type, id, changes });
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      let rows = [...(h.tables[table] ?? [])];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.order = () => q;
      q.eq = (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return q; };
      q.in = (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return q; };
      q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      q.then = (res: (v: unknown) => unknown) => res({ data: rows, error: null });
      q.insert = async (r: unknown) => { h.inserted.push([table, r]); return { error: null }; };
      q.delete = () => ({ eq: async (_c: string, v: unknown) => { h.deleted.push([table, v]); return { error: null }; } });
      return q;
    },
  }),
}));

import {
  grantClientAccessManyAction,
  listClientAccessAction,
  revokeClientAccessAction,
} from "@/app/(app)/clients/[id]/access-actions";
import { seenThroughSitesOnly, siteReachNote, sitesReachingPerson } from "@/lib/scope/client-access";
import { validateBatch } from "@/lib/scope/site-access-picker";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const P = (id: string, role: string, first: string) => ({
  id, role, status: "Active", first_name: first, last_name: null, display_name: null, email: null,
});

beforeEach(() => {
  h.admin = true;
  h.inserted = [];
  h.deleted = [];
  h.audit = [];
  h.tables = {
    profiles: [P("jay", "Admin", "Jay"), P("rep1", "SalesRep", "Riya"), P("rep2", "SalesRep", "Sam"), P("pm1", "ProjectManager", "Pat")],
    clients: [
      { id: "c1", name: "Rep Co", created_by: "rep1", created_at: "2026-12-04T10:00:00Z" },
      { id: "old", name: "Top Tech", created_by: null, created_at: "2026-07-05T00:00:00Z" },
    ],
    client_assignments: [{ id: "ca1", client_id: "c1", user_id: "rep1", role: null, created_at: "2026-12-04" }],
    sites: [{ id: "s1", client_id: "c1" }, { id: "s2", client_id: "c1" }],
    site_assignments: [
      { site_id: "s1", user_id: "rep1", role: null },
      { site_id: "s2", user_id: "rep1", role: null },
      { site_id: "s1", user_id: "pm1", role: null },
    ],
  };
});

describe("the site interaction is spelled out (§2.8)", () => {
  const sg = [
    { siteId: "s1", userId: "rep1", role: null },
    { siteId: "s2", userId: null, role: "SalesRep" },
  ];
  const people = [
    { id: "rep1", label: "Riya", role: "SalesRep" },
    { id: "rep2", label: "Sam", role: "SalesRep" },
    { id: "pm1", label: "Pat", role: "ProjectManager" },
  ];

  it("counts sites reaching a person directly and through their role, once each", () => {
    expect(sitesReachingPerson({ id: "rep1", role: "SalesRep" }, sg)).toBe(2);
    expect(sitesReachingPerson({ id: "pm1", role: "ProjectManager" }, sg)).toBe(0);
  });

  it("a row says when the person still sees the client through sites, and says nothing otherwise", () => {
    expect(siteReachNote({ userId: "rep1", role: null }, sg, people)).toBe("also sees this client through 2 assigned sites");
    expect(siteReachNote({ userId: "pm1", role: null }, sg, people)).toBeNull();
    expect(siteReachNote({ userId: null, role: "SalesRep" }, sg, people)).toBe("this role also sees this client through 1 assigned site");
  });

  it("lists people who see the client only through its sites; a client grant (or role grant) takes them off the list", () => {
    expect(seenThroughSitesOnly(people, [], sg).map((p) => p.label)).toEqual(["Riya", "Sam"]);
    expect(seenThroughSitesOnly(people, [{ userId: "rep1", role: null }], sg).map((p) => p.label)).toEqual(["Sam"]);
    expect(seenThroughSitesOnly(people, [{ userId: null, role: "SalesRep" }], sg)).toEqual([]);
  });
});

describe("listing who can see a client", () => {
  it("shows the creator's grant with its site note, site-only viewers, and created_by as a record", async () => {
    const res = await listClientAccessAction("c1");
    if (!res.ok) throw new Error(res.error);
    expect(res.data.rows).toEqual([
      expect.objectContaining({ id: "ca1", userId: "rep1", label: "Riya", siteNote: "also sees this client through 2 assigned sites" }),
    ]);
    expect(res.data.throughSitesOnly).toEqual([{ id: "pm1", label: "Pat", sites: 1 }]);
    expect(res.data.createdBy).toEqual({ label: "Riya", at: "2026-12-04T10:00:00Z" });
    // Admins aren't offered (they see everything)
    expect(res.data.users.map((u) => u.id)).not.toContain("jay");
  });

  it("a pre-existing client with no creator says so and has no grants", async () => {
    const res = await listClientAccessAction("old");
    if (!res.ok) throw new Error(res.error);
    expect(res.data.createdBy).toBeNull();
    expect(res.data.rows).toEqual([]);
    expect(res.data.throughSitesOnly).toEqual([]);
  });
});

describe("granting and removing — Admin only, audited", () => {
  it("an Admin grants several in one insert, with one audit row per grant", async () => {
    const res = await grantClientAccessManyAction({
      clientId: "c1",
      entries: [{ kind: "user", id: "rep2" }, { kind: "role", id: "ProjectManager" }],
    });
    expect(res).toEqual({ ok: true, data: { granted: 2 } });
    expect(h.inserted).toEqual([
      ["client_assignments", [
        { client_id: "c1", user_id: "rep2", role: null, created_by: "jay" },
        { client_id: "c1", user_id: null, role: "ProjectManager", created_by: "jay" },
      ]],
    ]);
    expect(h.audit).toEqual([
      { type: "client", id: "c1", changes: { client_access: { from: null, to: "granted user:rep2" } } },
      { type: "client", id: "c1", changes: { client_access: { from: null, to: "granted role:ProjectManager" } } },
    ]);
  });

  it("an Admin removes the creator's own grant, and the removal is audited", async () => {
    const res = await revokeClientAccessAction({ clientId: "c1", assignmentId: "ca1" });
    expect(res).toEqual({ ok: true, data: null });
    expect(h.deleted).toEqual([["client_assignments", "ca1"]]);
    expect(h.audit).toEqual([{ type: "client", id: "c1", changes: { client_access: { from: "granted user:rep1", to: null } } }]);
  });

  it("a rep calling the grant endpoint directly is refused, and nothing is written", async () => {
    h.admin = false;
    const res = await grantClientAccessManyAction({ clientId: "old", entries: [{ kind: "user", id: "rep1" }] });
    expect(res).toEqual({ ok: false, error: "Admin access required." });
    expect(h.inserted).toEqual([]);
    expect(h.audit).toEqual([]);
  });

  it("a rep calling remove or list directly is refused too", async () => {
    h.admin = false;
    expect(await revokeClientAccessAction({ clientId: "c1", assignmentId: "ca1" })).toEqual({ ok: false, error: "Admin access required." });
    expect(await listClientAccessAction("c1")).toEqual({ ok: false, error: "Admin access required." });
    expect(h.deleted).toEqual([]);
  });

  it("refuses granting someone who already has the client, naming the client", async () => {
    const res = await grantClientAccessManyAction({ clientId: "c1", entries: [{ kind: "user", id: "rep1" }] });
    expect(res).toEqual({ ok: false, error: "One of the chosen people can already see this client. Nothing was granted." });
    expect(h.inserted).toEqual([]);
  });

  it("the site wording is unchanged", () => {
    const r = validateBatch({ entries: [{ kind: "role", id: "Admin" }], granted: [], validRoles: ["Admin"], activeUserIds: new Set() });
    expect(r).toEqual({ ok: false, error: "Admins already see every site; choose another role." });
  });
});

describe("the control on the client page", () => {
  it("shows each row's site note, the site-only viewers, and the creator as a record", async () => {
    const { ClientAccessSection } = await import("@/components/scope/ClientAccessSection");
    render(<ClientAccessSection clientId="c1" />);
    const granted = await screen.findByLabelText("Granted access");
    expect(within(granted).getByText("Riya")).toBeTruthy();
    expect(within(granted).getByText("also sees this client through 2 assigned sites")).toBeTruthy();
    expect(within(granted).getByRole("button", { name: "Remove Riya" })).toBeTruthy();
    const viaSites = screen.getByLabelText("Sees this client through its sites");
    expect(within(viaSites).getByText(/Pat/)).toBeTruthy();
    expect(screen.getByTestId("client-created-by").textContent).toMatch(/Created by Riya on .* a record only; it doesn't give access\./);
  });

  it("picks several, shows chips, grants in ONE call; already-granted is labelled, not hidden", async () => {
    const { ClientAccessSection } = await import("@/components/scope/ClientAccessSection");
    render(<ClientAccessSection clientId="c1" />);
    await screen.findByLabelText("Granted access");
    // Riya already has it: shown as granted, not selectable
    expect(screen.queryByRole("button", { name: "Select Riya" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Select Sam" }));
    await userEvent.click(screen.getByRole("button", { name: "Select Everyone with the Project Manager role" }));
    const chips = screen.getByLabelText("Chosen to grant");
    expect(within(chips).getByText("Sam")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Grant access (2)" }));
    expect(h.inserted).toHaveLength(1);
  });
});

describe("migration 0147", () => {
  const sql = read("supabase/migrations/0147_scope4_client_grants.sql");
  const body = sql.slice(0, sql.indexOf("-- ── Reverse"));
  const fn = body.slice(body.indexOf("FUNCTION public.nx_can_see_client("));
  const canSee = fn.slice(0, fn.indexOf("$$;"));

  it("visibility is 'a site I hold OR a grant on this client' — created_by grants nothing", () => {
    expect(canSee).toMatch(/nx_visible_site_ids\(\)/);
    expect(canSee).toMatch(/nx_visible_client_ids\(\)/);
    expect(canSee).not.toMatch(/created_by/);
    const sel = body.slice(body.indexOf("CREATE POLICY clients_scope_select"), body.indexOf("CREATE POLICY clients_scope_update"));
    const upd = body.slice(body.indexOf("CREATE POLICY clients_scope_update"), body.indexOf("-- clients_scope_insert"));
    expect(sel).not.toMatch(/created_by/);
    expect(upd).not.toMatch(/created_by/);
  });

  it("created_by itself is untouched (no column change, no row update)", () => {
    expect(body).not.toMatch(/ALTER TABLE public\.clients/);
    expect(body).not.toMatch(/UPDATE\s+public\.clients/i);
  });

  it("only an Admin writes client grants; anyone reads only their own", () => {
    expect(body).toMatch(/client_assignments_admin_write ON public\.client_assignments FOR ALL TO authenticated\s+USING \(public\.is_admin\(\)\) WITH CHECK \(public\.is_admin\(\)\)/);
    expect(body).toMatch(/client_assignments_select_own_or_admin[\s\S]*user_id = auth\.uid\(\)/);
  });

  it("the creator grant is written once, on INSERT only, and audited", () => {
    expect(body).toMatch(/CREATE TRIGGER clients_grant_creator AFTER INSERT ON public\.clients/);
    const stmt = body.slice(body.indexOf("CREATE TRIGGER clients_grant_creator"));
    expect(stmt.slice(0, stmt.indexOf(";"))).not.toMatch(/UPDATE/);
    expect(body).toMatch(/nx_grant_client_to_creator[\s\S]*INSERT INTO public\.activity_log[\s\S]*client_access/);
  });

  it("backfills only clients with a recorded creator; blank-creator clients get nothing", () => {
    expect(body).toMatch(/WHERE c\.created_by IS NOT NULL AND p\.role <> 'Admin'/);
    expect(body).toContain("SCOPE-4 check: % grants on clients with no creator");
  });
});

describe("the database check covers the brief's scenarios", () => {
  const check = read("supabase/tests/scope4_client_grants_check.sql");
  it.each([
    ["a rep creates a client and sees it immediately", "('r1_sees_own_client', '1')"],
    ["no site under it: removing the grant takes the client away", "('r1_after_c2_removal', '0')"],
    ["a site still held: the rep keeps the client", "('r1_after_c1_grant_removal', '1')"],
    ["removing both takes it away", "('r1_after_both_removed_client', '0')"],
    ["the existing clients stay hidden from reps", "('r1_sees_existing_clients', '0')"],
    ["…and carry no grants", "('blank_clients_with_grants', '0')"],
    ["a removed site grant is not re-granted", "('site_not_regranted', '0')"],
    ["a rep can't grant themselves a client (direct insert)", "('r1_self_grant_existing_client_direct', 'blocked')"],
    ["…or grant their role", "('r1_role_grant_existing_client', 'blocked')"],
    ["created_by is kept", "('created_by_kept', '2')"],
    ["the automatic grants are audited", "('audit_rows_auto', '2')"],
  ])("%s", (_label, row) => {
    expect(check).toContain(row);
  });
});

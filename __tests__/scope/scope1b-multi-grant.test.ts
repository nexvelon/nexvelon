// SCOPE-1B — several people and roles granted to a site in one action.
//   • three entries → three assignments and three audit rows;
//   • a failure part-way writes NOTHING (one INSERT for the whole batch);
//   • already-granted entries can't be granted again;
//   • a single grant (the old control) writes exactly the row a batch does, so
//     the resolver sees the same thing either way;
//   • the picker's search filters people and roles, shows granted entries as
//     granted, shows each role's reach, and flags a redundant person.

import { describe, it, expect, beforeEach, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  me: { id: "admin", role: "Admin", status: "Active" } as Record<string, string> | null,
  tables: {} as Record<string, Row[]>,
  activity: [] as unknown[][],
  failInsert: false,
  idc: 0,
}));

/** A tiny in-memory Supabase: eq-filters, a thenable select, and an INSERT that
 *  is all-or-nothing and enforces site_assignments' unique (site,user)/(site,role). */
function fakeClient() {
  const query = (table: string) => {
    const filters: [string, unknown][] = [];
    const rows = () => (h.tables[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => {
        filters.push([k, v]);
        return q;
      },
      order: () => q,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
      insert: (input: Row | Row[]) => {
        const batch = Array.isArray(input) ? input : [input];
        const result = (() => {
          if (h.failInsert) return { error: { code: "XX000", message: "boom" } };
          const existing = h.tables[table] ?? [];
          const all = [...existing];
          for (const r of batch) {
            const dup = all.some(
              (e) =>
                e.site_id === r.site_id &&
                ((r.user_id && e.user_id === r.user_id) || (r.role && e.role === r.role))
            );
            if (dup) return { error: { code: "23505", message: "duplicate key" } };
            all.push({ id: `sa-${++h.idc}`, ...r });
          }
          h.tables[table] = all; // only now — nothing lands if any row fails
          return { error: null };
        })();
        return { then: (res: (v: unknown) => unknown) => Promise.resolve(result).then(res) };
      },
      delete: () => ({
        eq: async (k: string, v: unknown) => {
          h.tables[table] = (h.tables[table] ?? []).filter((r) => r[k] !== v);
          return { error: null };
        },
      }),
    };
    return q;
  };
  return { from: query, auth: { getUser: async () => ({ data: { user: { id: h.me?.id } } }) } };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/permissions/resolve", () => ({
  requireAdmin: async () =>
    h.me && h.me.role === "Admin" && h.me.status === "Active"
      ? { ok: true, profile: h.me }
      : { ok: false, error: "Admin access required." },
}));
vi.mock("@/lib/api/activity-log", () => ({
  logActivity: async (...args: unknown[]) => {
    h.activity.push(args);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  grantSiteAccessAction,
  grantSiteAccessManyAction,
  listSiteAccessAction,
} from "@/app/(app)/sites/[id]/access-actions";
import { buildOptions, validateBatch, type Entry } from "@/lib/scope/site-access-picker";

const profile = (id: string, role: string, first: string) => ({
  id,
  role,
  status: "Active",
  first_name: first,
  last_name: "Test",
  display_name: null,
  email: `${id}@x.co`,
});

beforeEach(() => {
  h.me = { id: "admin", role: "Admin", status: "Active" };
  h.activity = [];
  h.failInsert = false;
  h.idc = 0;
  h.tables = {
    sites: [{ id: "s1", name: "Head Office" }],
    site_assignments: [{ id: "sa-jay", site_id: "s1", user_id: "admin", role: null }],
    profiles: [
      profile("admin", "Admin", "Jay"),
      profile("rep1", "SalesRep", "Riya"),
      profile("rep2", "SalesRep", "Sam"),
      profile("pm1", "ProjectManager", "Pat"),
      profile("tech1", "Technician", "Toni"),
    ],
  };
});

const assignments = () => h.tables.site_assignments.filter((r) => r.id !== "sa-jay");

describe("grant several at once", () => {
  it("three entries → three assignments and three audit rows", async () => {
    const entries: Entry[] = [
      { kind: "user", id: "rep1" },
      { kind: "role", id: "ProjectManager" },
      { kind: "user", id: "tech1" },
    ];
    const res = await grantSiteAccessManyAction({ siteId: "s1", entries });
    expect(res).toEqual({ ok: true, data: { granted: 3 } });
    expect(assignments().map((r) => [r.user_id, r.role, r.created_by])).toEqual([
      ["rep1", null, "admin"],
      [null, "ProjectManager", "admin"],
      ["tech1", null, "admin"],
    ]);
    expect(h.activity.map((a) => a[3])).toEqual([
      { site_access: { from: null, to: "granted user:rep1" } },
      { site_access: { from: null, to: "granted role:ProjectManager" } },
      { site_access: { from: null, to: "granted user:tech1" } },
    ]);
    expect(h.activity.every((a) => a[0] === "site" && a[1] === "s1" && a[2] === "update")).toBe(true);
  });

  it("a database failure part-way leaves NOTHING granted and nothing audited", async () => {
    h.failInsert = true;
    const res = await grantSiteAccessManyAction({
      siteId: "s1",
      entries: [{ kind: "user", id: "rep1" }, { kind: "user", id: "rep2" }],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Nothing was granted/);
    expect(assignments()).toEqual([]);
    expect(h.activity).toEqual([]);
  });

  it("a batch that includes someone who already has access grants nobody else either", async () => {
    const res1 = await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "user", id: "rep2" }] });
    expect(res1.ok).toBe(true);
    h.activity = [];
    const res = await grantSiteAccessManyAction({
      siteId: "s1",
      entries: [{ kind: "user", id: "rep1" }, { kind: "user", id: "rep2" }],
    });
    expect(res.ok).toBe(false);
    expect(assignments().map((r) => r.user_id)).toEqual(["rep2"]); // rep1 NOT granted
    expect(h.activity).toEqual([]);
  });

  it("an entry that already has access can't be granted again, and nothing in the batch is", async () => {
    await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "role", id: "SalesRep" }] });
    const before = assignments().length;
    const res = await grantSiteAccessManyAction({
      siteId: "s1",
      entries: [{ kind: "user", id: "tech1" }, { kind: "role", id: "SalesRep" }],
    });
    expect(res).toEqual({ ok: false, error: "One of the chosen roles can already see this site. Nothing was granted." });
    expect(assignments().length).toBe(before);
  });

  it("refuses Admin, inactive people, and an empty batch", async () => {
    expect((await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "role", id: "Admin" }] })).ok).toBe(false);
    expect((await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "user", id: "ghost" }] })).ok).toBe(false);
    expect((await grantSiteAccessManyAction({ siteId: "s1", entries: [] })).ok).toBe(false);
    expect(assignments()).toEqual([]);
  });

  it("a non-Admin can't batch-grant", async () => {
    h.me = { id: "rep1", role: "SalesRep", status: "Active" };
    const res = await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "user", id: "rep1" }] });
    expect(res).toEqual({ ok: false, error: "Admin access required." });
    expect(assignments()).toEqual([]);
  });

  it("a person also covered by a granted role is still granted (redundant, not blocked)", async () => {
    await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "role", id: "SalesRep" }] });
    const res = await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "user", id: "rep1" }] });
    expect(res.ok).toBe(true);
  });
});

describe("the old single grant and the new batch write the same row", () => {
  it("so the resolver (nx_visible_site_ids, which reads only site_id/user_id/role) sees the same", async () => {
    await grantSiteAccessAction({ siteId: "s1", userId: "rep1" });
    await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "user", id: "rep2" }] });
    await grantSiteAccessAction({ siteId: "s1", role: "Technician" });
    await grantSiteAccessManyAction({ siteId: "s1", entries: [{ kind: "role", id: "ProjectManager" }] });
    const shape = (r: Row) => Object.keys(r).filter((k) => k !== "id").sort().join(",");
    const shapes = new Set(assignments().map(shape));
    expect([...shapes]).toEqual(["created_by,role,site_id,user_id"]);
    expect(assignments().map((r) => [r.user_id, r.role])).toEqual([
      ["rep1", null],
      ["rep2", null],
      [null, "Technician"],
      [null, "ProjectManager"],
    ]);
  });
});

describe("listing: each role's reach today", () => {
  it("counts active people holding each role", async () => {
    const res = await listSiteAccessAction("s1");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const count = (r: string) => res.data.roles.find((x) => x.value === r)?.count;
    expect(count("SalesRep")).toBe(2);
    expect(count("ProjectManager")).toBe(1);
    expect(count("Accountant")).toBe(0);
    expect(res.data.roles.some((r) => r.value === "Admin")).toBe(false);
    expect(res.data.users.map((u) => u.id)).not.toContain("admin");
  });
});

describe("picker logic", () => {
  const users = [
    { id: "rep1", label: "Riya Test", role: "SalesRep", roleLabel: "Sales Rep" },
    { id: "pm1", label: "Pat Test", role: "ProjectManager", roleLabel: "Project Manager" },
  ];
  const roles = [
    { value: "SalesRep", label: "Sales Rep", count: 2 },
    { value: "Technician", label: "Technician", count: 1 },
  ];

  it("search filters both people and roles", () => {
    const o = buildOptions({ users, roles, granted: [], selected: [], search: "sales" });
    expect(o.people.map((p) => p.label)).toEqual(["Riya Test"]); // matched by role name
    expect(o.roles.map((r) => r.label)).toEqual(["Everyone with the Sales Rep role"]);
    const t = buildOptions({ users, roles, granted: [], selected: [], search: "tech" });
    expect(t.people).toEqual([]);
    expect(t.roles.map((r) => r.entry.id)).toEqual(["Technician"]);
    const pat = buildOptions({ users, roles, granted: [], selected: [], search: "pat" });
    expect(pat.people.map((p) => p.entry.id)).toEqual(["pm1"]);
    expect(pat.roles).toEqual([]);
  });

  it("already-granted entries are listed as granted, not hidden", () => {
    const o = buildOptions({
      users,
      roles,
      granted: [{ userId: "pm1", role: null }, { userId: null, role: "Technician" }],
      selected: [],
      search: "",
    });
    expect(o.people.find((p) => p.entry.id === "pm1")?.granted).toBe(true);
    expect(o.roles.find((r) => r.entry.id === "Technician")?.granted).toBe(true);
    expect(o.people.length).toBe(2);
    expect(o.roles.length).toBe(2);
  });

  it("a role option shows its reach", () => {
    const o = buildOptions({ users, roles, granted: [], selected: [], search: "" });
    expect(o.roles.map((r) => r.detail)).toEqual(["2 people", "1 person"]);
  });

  it("a person covered by a granted or chosen role is flagged, not blocked", () => {
    const viaGrant = buildOptions({ users, roles, granted: [{ userId: null, role: "SalesRep" }], selected: [], search: "" });
    expect(viaGrant.people.find((p) => p.entry.id === "rep1")).toMatchObject({ coveredBy: "Sales Rep", granted: false });
    const viaPick = buildOptions({ users, roles, granted: [], selected: [{ kind: "role", id: "SalesRep" }], search: "" });
    expect(viaPick.people.find((p) => p.entry.id === "rep1")?.coveredBy).toBe("Sales Rep");
    expect(viaPick.people.find((p) => p.entry.id === "pm1")?.coveredBy).toBeNull();
  });

  it("validateBatch drops a double pick to one grant", () => {
    const v = validateBatch({
      entries: [{ kind: "user", id: "rep1" }, { kind: "user", id: "rep1" }],
      granted: [],
      validRoles: ["SalesRep"],
      activeUserIds: new Set(["rep1"]),
    });
    expect(v).toEqual({ ok: true, rows: [{ user_id: "rep1", role: null }] });
  });
});

// SCOPE-3 — Sales Reps create their own clients and sites.
//
// The row-level behaviour is proven against the real database by
// supabase/tests/scope3_create_check.sql (37 checks, rolled back): a rep creates a
// client and immediately sees it; creates a site and immediately holds it; sees none
// of the 4 existing clients or 6 existing sites; two reps don't see each other's;
// Jay sees everything; a revoked or denied create permission is refused by the
// database itself. These tests cover the app side and guard the migration text.

import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  me: { id: "rep-1", role: "SalesRep", status: "Active", email: "rep@x.co" } as Record<string, string> | null,
  denied: new Set<string>(), // per-user denies, as Users & Permissions would set them
  createdClients: [] as Record<string, unknown>[],
  createdSites: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/profile", () => ({ getCurrentProfile: async () => h.me }));
vi.mock("@/lib/permissions/resolve", async () => {
  const { hasPermission } = await import("@/lib/permissions");
  return {
    adaptDbRole: (r: string) => r,
    // DB-resolved in the app: role baseline, minus any per-user deny.
    can: async (resource: string, action: string) =>
      !!h.me &&
      !h.denied.has(`${resource}:${action}`) &&
      hasPermission(h.me.role as never, resource as never, action as never),
    requireAdmin: async () => ({ ok: false, error: "Admin access required." }),
  };
});
vi.mock("@/lib/api/clients", () => ({
  getClients: vi.fn(),
  getSitesByClient: vi.fn(),
  createClient: async (p: Record<string, unknown>) => {
    h.createdClients.push(p);
    return { id: "c-new", name: String(p.name) };
  },
  createSite: async (p: Record<string, unknown>) => {
    h.createdSites.push(p);
    return { id: "s-new", name: String(p.name), client_id: String(p.client_id) };
  },
  createContact: vi.fn(),
  deleteClient: vi.fn(),
  deleteContact: vi.fn(),
  deleteSite: vi.fn(),
  getClientById: async () => null,
  getContactsByClient: vi.fn(),
  listSites: vi.fn(),
  updateClient: vi.fn(),
  updateContact: vi.fn(),
  updateSite: vi.fn(),
}));
vi.mock("@/lib/api/activity-log", () => ({ logActivity: vi.fn(async () => {}), computeChanges: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/api/invitation-storage", () => ({ deleteInvitationStorage: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: h.me?.id ?? null } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createClientAction, createSiteAction } from "@/app/(app)/clients/actions";
import { hasPermission } from "@/lib/permissions";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const as = (role: string, id = `${role}-1`) => {
  h.me = { id, role, status: "Active", email: `${id}@x.co` };
};

beforeEach(() => {
  as("SalesRep", "rep-1");
  h.denied = new Set();
  h.createdClients = [];
  h.createdSites = [];
});

describe("the permissions", () => {
  it("adding a client and adding a site are separate cells; Sales Rep holds both", () => {
    expect(hasPermission("SalesRep", "clients", "create")).toBe(true);
    expect(hasPermission("SalesRep", "sites", "create")).toBe(true);
    expect(hasPermission("Admin", "sites", "create")).toBe(true);
    for (const role of ["ProjectManager", "Technician", "Accountant", "ViewOnly", "Warehouse", "Subcontractor"] as const) {
      expect(hasPermission(role, "clients", "create"), role).toBe(false);
      expect(hasPermission(role, "sites", "create"), role).toBe(false);
    }
  });
});

describe("a rep creates a client", () => {
  it("is allowed, and the creator is the signed-in rep", async () => {
    const res = await createClientAction({ name: "Rep Co" } as never);
    expect(res.ok).toBe(true);
    expect(h.createdClients[0].created_by).toBe("rep-1");
  });

  it("the creator can't be forged from the browser", async () => {
    await createClientAction({ name: "Rep Co", created_by: "someone-else" } as never);
    expect(h.createdClients[0].created_by).toBe("rep-1");
  });

  it("revoking create-client is enforced when the action is called directly", async () => {
    h.denied.add("clients:create");
    const res = await createClientAction({ name: "After revoke" } as never);
    expect(res).toEqual({ ok: false, error: "You don't have permission to add clients." });
    expect(h.createdClients).toEqual([]);
  });

  it("revoking create-client doesn't take away create-site (separate cells)", async () => {
    h.denied.add("clients:create");
    const res = await createSiteAction({ client_id: "c-mine", name: "Still allowed" } as never);
    expect(res.ok).toBe(true);
  });
});

describe("a rep creates a site", () => {
  it("is allowed, and the creator is the signed-in rep", async () => {
    const res = await createSiteAction({ client_id: "c-mine", name: "Rep site" } as never);
    expect(res.ok).toBe(true);
    expect(h.createdSites[0].created_by).toBe("rep-1");
  });

  it("revoking create-site is enforced when the action is called directly", async () => {
    h.denied.add("sites:create");
    const res = await createSiteAction({ client_id: "c-mine", name: "After revoke" } as never);
    expect(res).toEqual({ ok: false, error: "You don't have permission to add sites." });
    expect(h.createdSites).toEqual([]);
  });
});

describe("Jay", () => {
  it("creates clients and sites, stamped as himself", async () => {
    as("Admin", "jay");
    await createClientAction({ name: "Jay Co" } as never);
    await createSiteAction({ client_id: "c1", name: "Jay site" } as never);
    expect(h.createdClients[0].created_by).toBe("jay");
    expect(h.createdSites[0].created_by).toBe("jay");
  });
});

describe("the UI asks for the right permission", () => {
  it("every Add site button and the new-site page check sites:create", () => {
    for (const f of [
      "app/(app)/clients/_components/SitesPane.tsx",
      "app/(app)/clients/_components/ClientHeader.tsx",
      "app/(app)/sites/SitesView.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toContain('<Can resource="sites" action="create" fallback={<NoCreateReason what="sites" />}>');
      expect(src, f).not.toContain('<Can resource="clients" action="create"');
    }
    expect(read("app/(app)/sites/new/page.tsx")).toContain('can("sites", "create")');
  });

  it("Add client checks clients:create", () => {
    expect(read("app/(app)/clients/ClientsView.tsx")).toContain(
      '<Can resource="clients" action="create" fallback={<NoCreateReason what="clients" />}>'
    );
    expect(read("app/(app)/clients/new/page.tsx")).toContain('can("clients", "create")');
  });
});

describe("migration 0145", () => {
  const sql = read("supabase/migrations/0145_scope3_rep_creates_clients_sites.sql");
  const body = sql.slice(0, sql.indexOf("-- ── Reverse"));

  it("leaves every existing client and site without a creator (no backfill)", () => {
    expect(body).toMatch(/ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL;/);
    expect(body).not.toMatch(/created_by uuid[^;]*DEFAULT/i);
    expect(body).not.toMatch(/UPDATE\s+public\.(clients|sites)\b/i);
    expect(body).toContain("SCOPE-3 check: % clients have a creator");
    expect(body).toContain("SCOPE-3 check: % sites have a creator");
  });

  it("client visibility is 'a site I hold OR a client I created', for reading and writing", () => {
    const fn = body.slice(body.indexOf("FUNCTION public.nx_can_see_client("));
    expect(fn.slice(0, fn.indexOf("$$;"))).toMatch(/nx_visible_site_ids\(\)[\s\S]*c\.created_by = auth\.uid\(\)/);
    expect(body).toMatch(/clients_scope_insert[\s\S]*created_by = auth\.uid\(\) AND public\.nx_has_perm\('clients', 'create'\)/);
    expect(body).toMatch(/clients_scope_update[\s\S]*USING \(public\.nx_can_see_client\(id\)\)/);
  });

  it("a site goes only on a client the rep can see, with sites:create, and the creator is given it in site_assignments", () => {
    expect(body).toMatch(/sites_scope_insert[\s\S]*nx_has_perm\('sites', 'create'\)[\s\S]*nx_can_see_client\(client_id\)/);
    expect(body).toMatch(/AFTER INSERT ON public\.sites[\s\S]*nx_grant_site_to_creator/);
    expect(body).toMatch(/INSERT INTO public\.site_assignments \(site_id, user_id, created_by\)/);
  });

  it("the new grants are audited (§5)", () => {
    expect(body).toMatch(/\('SalesRep', 'clients', 'create'\),\s*\('SalesRep', 'sites', 'create'\)/);
    expect(body).toMatch(/permission_audit[\s\S]*'SalesRep', 'clients', 'create', 'role_baseline_grant'/);
    expect(body).toMatch(/permission_audit[\s\S]*'SalesRep', 'sites', 'create', 'role_baseline_grant'/);
  });
});

describe("the database check covers the brief's scenarios", () => {
  const check = read("supabase/tests/scope3_create_check.sql");
  it.each([
    ["a rep creates a client and immediately sees it", "('r1_sees_own_client', '1')"],
    ["creates a site and immediately holds it", "('r1_holds_own_site', '1')"],
    ["sees none of the existing clients", "('r1_sees_existing_clients', '0')"],
    ["sees none of the existing sites", "('r1_sees_existing_sites', '0')"],
    ["two reps don't see each other's clients", "('r2_sees_r1_client', '0')"],
    ["…in either direction", "('r1_sees_r2_client', '0')"],
    ["Jay sees everything", "('admin_sees_clients', 'PRE_CLIENTS+2')"],
    ["a denied create-client is refused by the database", "('r1_denied_create_client', 'blocked')"],
    ["a revoked create-site is refused by the database", "('r2_revoked_create_site', 'blocked')"],
    ["a rep can't put a site on someone else's client", "('r2_site_on_r1_client', 'blocked')"],
  ])("%s", (_label, row) => {
    expect(check).toContain(row);
  });
});

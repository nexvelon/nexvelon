// SCOPE-1 — the server-side holes this change closes, one assertion each:
//   • upsertQuoteAction had NO permission check (anyone could create, edit or
//     approve any quote). Now: create/edit need the permission, approve is Admin-only,
//     a non-Admin quote must be on a site, and an RLS refusal reads plainly.
//   • client/site/contact create had no gate. Now only clients:create (Admin) may.
//   • "Who can see this site" is Admin-only and every grant/revoke is audited (§5).
//   • The scope banner says why a list is short or empty (§2.8).

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Quote } from "@/lib/types";

const h = vi.hoisted(() => ({
  me: { id: "u1", role: "SalesRep", status: "Active", email: "rep@x.co" } as Record<string, string> | null,
  prior: null as Quote | null,
  upsertThrows: null as Error | null,
  saved: [] as unknown[],
  createdClients: [] as unknown[],
  createdSites: [] as unknown[],
  activity: [] as unknown[][],
  inserts: [] as unknown[],
  insertError: null as { code?: string; message: string } | null,
}));

vi.mock("@/lib/auth/profile", () => ({ getCurrentProfile: async () => h.me }));
vi.mock("@/lib/permissions/resolve", async () => {
  const { hasPermission } = await import("@/lib/permissions");
  return {
    adaptDbRole: (r: string) => r,
    can: async (resource: string, action: string) =>
      !!h.me && hasPermission(h.me.role as never, resource as never, action as never),
    requireAdmin: async () =>
      h.me && h.me.role === "Admin" && h.me.status === "Active"
        ? { ok: true, profile: h.me }
        : { ok: false, error: "Admin access required." },
  };
});
vi.mock("@/lib/api/quotes", () => ({
  getQuoteById: async () => h.prior,
  upsertQuote: async (q: Quote) => {
    if (h.upsertThrows) throw h.upsertThrows;
    h.saved.push(q);
    return q;
  },
  listQuotes: vi.fn(),
  listProjectsReferencingQuote: vi.fn(),
  deleteQuote: vi.fn(),
  mintQuoteNumber: vi.fn(),
  findQuoteIdByNumber: vi.fn(),
  updateQuoteNumber: vi.fn(),
  updateQuoteDate: vi.fn(),
}));
vi.mock("@/lib/api/products", () => ({ getProductRowById: async () => null }));
vi.mock("@/lib/api/projects", () => ({ getProjectRow: async () => null }));
vi.mock("@/lib/api/quote-audit", () => ({
  logQuoteAuditEvent: vi.fn(async () => {}),
  getQuoteAuditEvents: vi.fn(),
  deleteQuoteAuditById: vi.fn(),
  deleteAllQuoteAuditForQuote: vi.fn(),
}));
vi.mock("@/lib/api/clients", () => ({
  getClients: vi.fn(),
  getSitesByClient: vi.fn(),
  createClient: async (p: unknown) => {
    h.createdClients.push(p);
    return { id: "c-new", name: "New" };
  },
  createSite: async (p: unknown) => {
    h.createdSites.push(p);
    return { id: "s-new", name: "New site", client_id: "c1" };
  },
  createContact: vi.fn(),
  deleteClient: vi.fn(),
  deleteContact: vi.fn(),
  deleteSite: vi.fn(),
  getClientById: async () => ({ id: "c1", name: "Client" }),
  getContactsByClient: vi.fn(),
  listSites: vi.fn(),
  updateClient: vi.fn(),
  updateContact: vi.fn(),
  updateSite: vi.fn(),
}));
vi.mock("@/lib/api/activity-log", () => ({
  logActivity: async (...args: unknown[]) => {
    h.activity.push(args);
  },
  computeChanges: () => ({}),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/api/invitation-storage", () => ({ deleteInvitationStorage: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    Object.assign(chain, {
      select: self,
      eq: self,
      order: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({ data: { id: "sa-1", user_id: "u2", role: null, name: "Site One" }, error: null }),
      single: async () => (h.insertError ? { data: null, error: h.insertError } : { data: { id: "sa-new" }, error: null }),
      insert: (row: unknown) => {
        h.inserts.push(row);
        return chain;
      },
      delete: () => ({ eq: async () => ({ error: null }) }),
    });
    return {
      auth: { getUser: async () => ({ data: { user: { id: h.me?.id ?? null } } }) },
      from: () => chain,
      rpc: async () => ({ data: [], error: null }),
    };
  },
}));
vi.mock("@/app/(app)/attachments/actions", () => ({ deleteAttachmentsForEntity: vi.fn() }));
vi.mock("@/lib/quote-audit-diff", () => ({ diffQuote: () => [] }));
vi.mock("@/lib/quotes/picker-adapters", () => ({ adaptClient: vi.fn(), adaptSite: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { upsertQuoteAction } from "@/app/(app)/quotes/actions";
import { createClientAction, createSiteAction } from "@/app/(app)/clients/actions";
import { grantSiteAccessAction, revokeSiteAccessAction } from "@/app/(app)/sites/[id]/access-actions";
import { scopeBannerText, SCOPE_EMPTY_TEXT } from "@/lib/scope/visibility";

const as = (role: string, status = "Active") => {
  h.me = { id: role === "Admin" ? "admin" : "u1", role, status, email: "x@x.co" };
};

function quote(over: Partial<Quote> = {}): Quote {
  return {
    id: "q1",
    number: "2601010900",
    clientId: "c1",
    siteId: "s1",
    status: "Draft",
    createdAt: "2026-01-01",
    expiresAt: "2026-02-01",
    ownerId: "u1",
    items: [],
    sections: [],
    ...over,
  } as unknown as Quote;
}

beforeEach(() => {
  as("SalesRep");
  h.prior = null;
  h.upsertThrows = null;
  h.saved = [];
  h.createdClients = [];
  h.createdSites = [];
  h.activity = [];
  h.inserts = [];
  h.insertError = null;
});

describe("upsertQuoteAction — was ungated", () => {
  it("a rep creates a quote on a site", async () => {
    const res = await upsertQuoteAction(quote());
    expect(res.ok).toBe(true);
    expect(h.saved).toHaveLength(1);
  });

  it("a rep cannot approve a quote — nothing is written", async () => {
    h.prior = quote();
    const res = await upsertQuoteAction(quote({ status: "Approved" }));
    expect(res).toEqual({ ok: false, error: "Only an Admin can approve a quote." });
    expect(h.saved).toEqual([]);
  });

  it("a Project Manager cannot approve either (approve is Admin-only)", async () => {
    as("ProjectManager");
    h.prior = quote();
    const res = await upsertQuoteAction(quote({ status: "Approved" }));
    expect(res.ok).toBe(false);
    expect(h.saved).toEqual([]);
  });

  it("an Admin can approve", async () => {
    as("Admin");
    h.prior = quote();
    const res = await upsertQuoteAction(quote({ status: "Approved" }));
    expect(res.ok).toBe(true);
  });

  it("a rep's quote must be on one of their sites", async () => {
    const res = await upsertQuoteAction(quote({ siteId: undefined }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/sites assigned to you/);
    expect(h.saved).toEqual([]);
  });

  it("someone without quotes:create can't create one", async () => {
    as("ViewOnly");
    const res = await upsertQuoteAction(quote());
    expect(res).toEqual({ ok: false, error: "You don't have permission to create quotes." });
  });

  it("a database refusal (a site they don't hold) reads plainly", async () => {
    h.upsertThrows = new Error('new row violates row-level security policy for table "quotes"');
    const res = await upsertQuoteAction(quote({ siteId: "someone-elses-site" }));
    expect(res).toEqual({ ok: false, error: "You can only save quotes on sites assigned to you." });
  });
});

describe("clients and sites — reps can't create", () => {
  it("a rep can't create a client, and is told why", async () => {
    const res = await createClientAction({ name: "Sneaky Co" } as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Only an Admin can add clients and sites/);
    expect(h.createdClients).toEqual([]);
  });

  it("a rep can't create a site", async () => {
    const res = await createSiteAction({ client_id: "c1", name: "Sneaky site" } as never);
    expect(res.ok).toBe(false);
    expect(h.createdSites).toEqual([]);
  });

  it("an Admin's create reaches the database", async () => {
    as("Admin");
    await createSiteAction({ client_id: "c1", name: "Real site" } as never);
    expect(h.createdSites).toHaveLength(1);
  });
});

describe("who can see this site — Admin-only, audited", () => {
  it("a rep can't grant themselves a site", async () => {
    const res = await grantSiteAccessAction({ siteId: "s2", userId: "u1" });
    expect(res).toEqual({ ok: false, error: "Admin access required." });
    expect(h.inserts).toEqual([]);
  });

  it("an Admin grants to a user and the site's timeline records it", async () => {
    as("Admin");
    const res = await grantSiteAccessAction({ siteId: "s2", userId: "u1" });
    expect(res.ok).toBe(true);
    expect(h.inserts[0]).toMatchObject({ site_id: "s2", user_id: "u1", role: null, created_by: "admin" });
    expect(h.activity[0].slice(0, 4)).toEqual(["site", "s2", "update", { site_access: { from: null, to: "granted user:u1" } }]);
  });

  it("an Admin grants to a role", async () => {
    as("Admin");
    await grantSiteAccessAction({ siteId: "s2", role: "SalesRep" });
    expect(h.inserts[0]).toMatchObject({ site_id: "s2", user_id: null, role: "SalesRep" });
  });

  it("refuses granting to Admin (they already see everything) or to nobody", async () => {
    as("Admin");
    expect((await grantSiteAccessAction({ siteId: "s2", role: "Admin" })).ok).toBe(false);
    expect((await grantSiteAccessAction({ siteId: "s2" })).ok).toBe(false);
    expect(h.inserts).toEqual([]);
  });

  it("a duplicate grant says so", async () => {
    as("Admin");
    h.insertError = { code: "23505", message: "dup" };
    expect(await grantSiteAccessAction({ siteId: "s2", userId: "u1" })).toEqual({
      ok: false,
      error: "They can already see this site.",
    });
  });

  it("revoke is audited with what was removed", async () => {
    as("Admin");
    const res = await revokeSiteAccessAction({ siteId: "s2", assignmentId: "sa-1" });
    expect(res.ok).toBe(true);
    expect(h.activity[0][3]).toEqual({ site_access: { from: "granted user:u2", to: null } });
  });
});

describe("the scope line (§2.8)", () => {
  it("a user with no sites is told why everything is empty", () => {
    expect(scopeBannerText({ kind: "sites", siteIds: [] })).toBe(SCOPE_EMPTY_TEXT);
    expect(SCOPE_EMPTY_TEXT).toMatch(/No sites are assigned to you yet/);
  });
  it("a scoped user sees how many sites they hold", () => {
    expect(scopeBannerText({ kind: "sites", siteIds: ["a", "b"] })).toBe("Showing records for the 2 sites assigned to you.");
    expect(scopeBannerText({ kind: "sites", siteIds: ["a"] })).toMatch(/the 1 site assigned/);
  });
  it("Admin, or an unreadable scope, shows nothing", () => {
    expect(scopeBannerText({ kind: "all" })).toBeNull();
    expect(scopeBannerText({ kind: "unknown" })).toBeNull();
  });
});

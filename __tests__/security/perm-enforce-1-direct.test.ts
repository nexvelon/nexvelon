// PERM-ENFORCE-1 — every server entry point is called DIRECTLY (no page, no UI),
// the way a crafted request would reach it. The page gate (NAV-1) is not an
// access control; these are.
//
//   1. Signed out: every exported server action in the app refuses and touches
//      no data — except the entry points that are public on purpose (listed with
//      their reason in PUBLIC below).
//   2. As a Sales Rep: every action in the modules Jay's baseline gives them no
//      access to (Vendors, Purchase Orders, RMAs, Devices, Subcontractors,
//      Reports, Activity) refuses and touches no data.
//   3. Records read through the caller's session: a quote / invoice the session
//      can't see is refused, never an empty success; a drawing is signed only
//      for the caller's own upload or a quote they can see.
//   4. Admin is unaffected.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const h = vi.hoisted(() => ({
  me: null as { id: string; role: string; status: string; email: string } | null,
  touched: [] as string[],
  sessionRow: null as unknown,
}));

// ── Data access is recorded; a refused call must leave this empty ────────────
function chain(): unknown {
  const terminal = async () => ({ data: h.sessionRow, error: null, count: 0 });
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: h.sessionRow, error: null }).then(res);
      if (prop === "maybeSingle" || prop === "single") return terminal;
      return () => new Proxy({}, handler);
    },
  };
  return new Proxy({}, handler);
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    h.touched.push("session-db");
    return {
      from: () => chain(),
      rpc: async () => ({ data: [], error: null }),
      storage: { from: () => chain() },
      auth: {
        getUser: async () => ({ data: { user: h.me ? { id: h.me.id } : null }, error: null }),
        signOut: async () => ({ error: null }),
      },
    };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    h.touched.push("service-role");
    return { from: () => chain(), storage: { from: () => chain() }, auth: { admin: chain() } };
  },
}));
vi.mock("@/lib/auth/profile", () => ({
  getCurrentProfile: async () => h.me,
  getProfileByIdAdmin: async () => null,
  updateProfileAdmin: async () => null,
  stampLogin: async () => {},
  isActiveStatus: (s: string) => s === "Active",
}));
vi.mock("@/lib/permissions/resolve", async (orig) => {
  const { hasPermission } = await import("@/lib/permissions");
  const real = await orig<typeof import("@/lib/permissions/resolve")>();
  const can = async (r: string, a: string) =>
    !!h.me && hasPermission(real.adaptDbRole(h.me.role as never), r as never, a as never);
  return {
    ...real,
    can,
    getCurrentAuth: async () =>
      h.me
        ? { profile: h.me, role: real.adaptDbRole(h.me.role as never), can: (r: string, a: string) => hasPermission(real.adaptDbRole(h.me!.role as never), r as never, a as never) }
        : { profile: null, role: null, can: () => false },
    requireAdmin: async () =>
      h.me?.role === "Admin" && h.me.status === "Active" ? { ok: true, profile: h.me } : { ok: false, error: "Admin access required." },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));

const ROOT = process.cwd();
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const ACTION_FILES = walk(join(ROOT, "app"))
  .filter((f) => f.endsWith(".ts") && readFileSync(f, "utf8").trimStart().startsWith('"use server"'))
  .map((f) => relative(ROOT, f));

/** Public on purpose — each authorises itself another way. */
const PUBLIC: Record<string, string> = {
  "app/(auth)/login/actions.ts": "signing in / out is how you become signed in",
  "app/auth/forgot-password/actions.ts": "requests a reset email for an address; no data returned",
  "app/auth/reset-password/actions.ts": "uses the one-time recovery session from the reset link",
  "app/auth/set-password/actions.ts": "uses the one-time invite session from the invite link",
  "app/auth/verify-otp/actions.ts": "verifies the one-time code being entered",
  "app/invite/[token]/actions.ts": "client onboarding portal: authorised by the unguessable invitation token",
  "app/q/[token]/actions.ts": "quote portal: authorised by the unguessable portal token",
};

const ARGS = ["x", "x", "x"];
async function callAll(file: string): Promise<{ name: string; result: unknown }[]> {
  const mod = (await import(`@/${file.replace(/\.ts$/, "")}`)) as Record<string, unknown>;
  const out: { name: string; result: unknown }[] = [];
  for (const [name, fn] of Object.entries(mod)) {
    if (typeof fn !== "function") continue;
    h.touched = [];
    let result: unknown;
    try {
      result = await (fn as (...a: unknown[]) => Promise<unknown>)(...ARGS);
    } catch (e) {
      result = { threw: e instanceof Error ? e.message : String(e) };
    }
    out.push({ name, result: { result, touched: [...h.touched] } });
  }
  return out;
}

function isCleanRefusal(r: unknown): boolean {
  return (
    typeof r === "object" && r !== null && (r as { ok?: unknown }).ok === false &&
    typeof (r as { error?: unknown }).error === "string"
  );
}

const SALES_REP = { id: "rep-1", role: "SalesRep", status: "Active", email: "rep@x.co" };
const ADMIN = { id: "admin-1", role: "Admin", status: "Active", email: "jay@x.co" };

beforeEach(() => {
  h.me = null;
  h.touched = [];
  h.sessionRow = null;
});

describe("1. signed out: every entry point refuses and reads nothing (except the public ones)", () => {
  it("finds the server action files (sanity)", () => {
    expect(ACTION_FILES.length).toBeGreaterThan(55);
  });

  const notPublic = () => ACTION_FILES.filter((f) => !(f in PUBLIC));

  it("every non-public exported action refuses cleanly with no data access", async () => {
    const bad: string[] = [];
    for (const file of notPublic()) {
      for (const { name, result } of await callAll(file)) {
        const { result: r, touched } = result as { result: unknown; touched: string[] };
        // An action may open its session client to read auth (signed-out check)
        // but must not reach the service role, and must refuse.
        if (!isCleanRefusal(r) || touched.includes("service-role")) {
          bad.push(`${file} :: ${name} → ${JSON.stringify(r).slice(0, 120)} touched=${touched.join(",")}`);
        }
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);
});

const REP_FORBIDDEN_MODULES: Record<string, string[]> = {
  Vendors: ["app/(app)/vendors/actions.ts"],
  "Purchase Orders": ["app/(app)/purchase-orders/actions.ts"],
  "Returns / RMAs": ["app/(app)/rmas/actions.ts"],
  Devices: ["app/(app)/devices/actions.ts"],
  Subcontractors: ["app/(app)/subcontractors/actions.ts"],
  Reports: [
    "app/(app)/reports/actions.ts",
    "app/(app)/reports/financial-actions.ts",
    "app/(app)/reports/operational-actions.ts",
    "app/(app)/reports/saved-actions.ts",
  ],
  Activity: ["app/(app)/activity/actions.ts"],
};

describe("2. a Sales Rep calling the modules they don't hold, directly", () => {
  for (const [label, files] of Object.entries(REP_FORBIDDEN_MODULES)) {
    it(`${label}: every endpoint is refused and touches no data`, async () => {
      h.me = SALES_REP;
      const bad: string[] = [];
      let n = 0;
      for (const file of files) {
        for (const { name, result } of await callAll(file)) {
          n += 1;
          const { result: r, touched } = result as { result: unknown; touched: string[] };
          if (!isCleanRefusal(r) || touched.length > 0) {
            bad.push(`${name} → ${JSON.stringify(r).slice(0, 120)} touched=${touched.join(",")}`);
          }
        }
      }
      expect(n).toBeGreaterThan(0);
      expect(bad).toEqual([]);
    }, 30_000);
  }

  it("the refusal names the module (not a crash, not an empty success)", async () => {
    h.me = SALES_REP;
    const { listVendorsAction } = await import("@/app/(app)/vendors/actions");
    expect(await listVendorsAction()).toEqual({ ok: false, error: "You don't have access to Vendors." });
    const { listRmasAction } = await import("@/app/(app)/rmas/actions");
    expect(await listRmasAction()).toEqual({ ok: false, error: "You don't have access to Returns / RMAs." });
  });

  it("a Sales Rep can't create inventory or read invoices directly (newly gated)", async () => {
    h.me = SALES_REP;
    const inv = await import("@/app/(app)/inventory/actions");
    for (const fn of [inv.createProductAction, inv.updateProductAction, inv.receiveStockAction, inv.deleteStockUnitAction]) {
      h.touched = [];
      const r = await (fn as (...a: unknown[]) => Promise<unknown>)("x", "x", "x");
      expect(isCleanRefusal(r)).toBe(true);
      expect(h.touched).toEqual([]);
    }
    const invoices = await import("@/app/(app)/invoices/actions");
    expect(await invoices.listInvoicesAction()).toEqual({ ok: false, error: "You don't have access to Financials." });
    expect(await invoices.getInvoiceByIdAction("i1")).toEqual({ ok: false, error: "You don't have access to Financials." });
  });
});

describe("3. records go through the caller's session (site scope + ownership)", () => {
  it("a quote the session can't see (another rep's site, or not theirs at own-only) is refused", async () => {
    h.me = SALES_REP;
    h.sessionRow = null; // RLS returns nothing for this id
    const { getQuoteByIdAction } = await import("@/app/(app)/quotes/actions");
    expect(await getQuoteByIdAction("q-other")).toEqual({
      ok: false,
      error: "This quote doesn't exist or isn't available to you.",
    });
  });

  it("a drawing is not signed for a path on a quote the caller can't see", async () => {
    h.me = SALES_REP;
    h.sessionRow = null;
    const { getSignedQuoteDrawingUrlAction } = await import("@/app/(app)/attachments/actions");
    const r = await getSignedQuoteDrawingUrlAction({ path: "someone-else/123-plan.pdf", quoteId: "q-other" });
    expect(r).toEqual({ ok: false, error: "This drawing isn't available to you." });
    expect(h.touched).not.toContain("service-role");
  });

  it("…nor for another user's path with no quote at all", async () => {
    h.me = SALES_REP;
    const { getSignedQuoteDrawingUrlAction } = await import("@/app/(app)/attachments/actions");
    h.touched = [];
    expect(await getSignedQuoteDrawingUrlAction({ path: "someone-else/123-plan.pdf" })).toEqual({
      ok: false,
      error: "This drawing isn't available to you.",
    });
    expect(h.touched).not.toContain("service-role");
  });

  it("an attachment on a record type with no mapping is refused, not checked against Inventory", async () => {
    h.me = SALES_REP;
    const { listAttachments } = await import("@/app/(app)/attachments/actions");
    expect(await listAttachments("something_new", "id")).toEqual({
      ok: false,
      error: "These attachments can't be opened here.",
    });
    // a device's files follow the Devices module, which a Sales Rep doesn't hold
    expect(await listAttachments("device", "d1")).toEqual({
      ok: false,
      error: "You don't have permission to manage these attachments.",
    });
  });

  it("exports run through the session (never the service role), so RLS bounds the rows", async () => {
    h.me = { ...SALES_REP, role: "ProjectManager" };
    const { exportOperationalReportAction } = await import("@/app/(app)/reports/operational-actions");
    h.touched = [];
    await exportOperationalReportAction({ reportKey: "pipeline", format: "csv" });
    expect(h.touched).not.toContain("service-role");
  });
});

describe("4. Admin is unaffected", () => {
  it("Admin passes every module gate the Sales Rep was refused", async () => {
    h.me = ADMIN;
    const refusedForAdmin: string[] = [];
    for (const files of Object.values(REP_FORBIDDEN_MODULES)) {
      for (const file of files) {
        for (const { name, result } of await callAll(file)) {
          const { result: r } = result as { result: { error?: string } };
          // a MODULE refusal (argument-specific refusals like an unknown report
          // key are not what this checks — the sweep passes placeholder args)
          if (isCleanRefusal(r) && /^You don't have access to /.test(r.error ?? "")) {
            refusedForAdmin.push(`${file} :: ${name}: ${r.error}`);
          }
        }
      }
    }
    expect(refusedForAdmin).toEqual([]);
  }, 60_000);
});

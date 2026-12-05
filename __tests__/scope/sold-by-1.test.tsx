// SOLD-BY-1 — who sold a service contract (and that person owns it), and who signed off
// each commissioning check.
//
// The row-level rules are proven against the real database by
// supabase/tests/sold_by_1_check.sql (51 checks, rolled back): two reps on the SAME site
// each see only what they sold; whoever ENTERED a contract sold by someone else doesn't
// see it; records·viewAll doesn't reveal another's contract; sharing reveals it to
// exactly that person or role and revoking hides it; Admin sees all; moving "sold by"
// moves visibility and is audited; a sign-off is stamped from the session (a forged
// signer is ignored), only an Admin can change it, and an old completed check stays
// "not recorded". These tests cover the app side by calling the actions directly and
// asserting payloads, and guard the SQL.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  me: { id: "acc-1", role: "Accountant", status: "Active" } as Record<string, string> | null,
  perms: new Set<string>(["financials:edit", "financials:view", "clients:view"]),
  admin: false,
  created: [] as unknown[],
  updated: [] as unknown[],
  createResult: { id: "k-1", contract: null as unknown },
  before: { contract: { id: "k-1", name: "K", sold_by: "rep-1", cadence: "monthly", billing_mode: "manual", billing_timing: "advance", start_date: "2027-01-01", end_date: null, status: "draft", client_id: "c1" } },
  audit: [] as { type: string; id: string; changes: Record<string, unknown> }[],
  inserted: [] as unknown[],
  deleted: [] as unknown[],
  tables: {} as Record<string, Record<string, unknown>[]>,
  rpcCalls: [] as unknown[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions/module-access", () => ({ requireModule: async () => null }));
vi.mock("@/lib/permissions/resolve", () => ({
  can: async (r: string, a: string) => h.perms.has(`${r}:${a}`),
  requireAdmin: async () => (h.admin ? { ok: true, profile: { id: "jay" } } : { ok: false, error: "Admin access required." }),
  adaptDbRole: (r: string) => r,
}));
vi.mock("@/lib/auth/profile", () => ({ getCurrentProfile: async () => h.me }));
vi.mock("@/lib/api/activity-log", () => ({
  logActivity: vi.fn(async (type: string, id: string, _a: string, changes: Record<string, unknown>) => {
    h.audit.push({ type, id, changes });
  }),
  computeChanges: () => ({}),
}));
vi.mock("@/lib/api/service-contracts", () => ({
  createServiceContract: vi.fn(async (input: unknown) => {
    h.created.push(input);
    return h.createResult;
  }),
  updateServiceContract: vi.fn(async (_id: string, input: unknown) => {
    h.updated.push(input);
    return { id: "k-1", name: "K", client_id: "c1" };
  }),
  getServiceContract: async () => h.before,
  listServiceContracts: vi.fn(),
  listServiceContractsForClient: vi.fn(),
  listServiceContractsForSite: vi.fn(),
  getRecurringRevenue: vi.fn(),
  listPendingContractDrafts: vi.fn(),
  setServiceContractStatus: vi.fn(),
}));
vi.mock("@/lib/recurring/generate", () => ({ generateDueContractInvoices: vi.fn() }));
vi.mock("@/lib/api/invoices", () => ({ issueInvoice: vi.fn() }));
vi.mock("@/lib/api/contract-conversion", () => ({
  convertQuoteToContract: vi.fn(),
  getContractConversionState: vi.fn(),
  ContractConversionError: class extends Error {},
}));
vi.mock("@/lib/api/contract-adjustments", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: unknown) => {
      h.rpcCalls.push([fn, args]);
      return { data: "k-new", error: null };
    },
    from: (table: string) => {
      let rows = [...(h.tables[table] ?? [])];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.order = () => q;
      q.neq = (col: string, v: unknown) => { rows = rows.filter((r) => r[col] !== v); return q; };
      q.eq = (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return q; };
      q.in = (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return q; };
      q.is = (col: string, v: unknown) => { rows = rows.filter((r) => (r[col] ?? null) === v); return q; };
      q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      q.then = (res: (v: unknown) => unknown) => res({ data: rows, error: null });
      q.insert = async (r: unknown) => { h.inserted.push([table, r]); return { error: null }; };
      q.delete = () => ({ eq: async (_c: string, v: unknown) => { h.deleted.push([table, v]); return { error: null }; } });
      return q;
    },
  }),
}));

import { createContractAction, updateContractAction, listSellerOptionsAction } from "@/app/(app)/contracts/actions";
import {
  grantContractAccessManyAction,
  listContractAccessAction,
  revokeContractAccessAction,
} from "@/app/(app)/contracts/[id]/access-actions";
import { signOffText, NOT_RECORDED } from "@/lib/commissioning/sign-off";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const P = (id: string, role: string, first: string, status = "Active") => ({
  id, role, status, first_name: first, last_name: null, display_name: null, email: null,
});
const INPUT = {
  opco: "guardian",
  clientId: "c1",
  name: "Monitoring — 200 King",
  cadence: "monthly",
  billingTiming: "advance",
  billingMode: "manual",
  startDate: "2027-01-01",
  lines: [{ description: "Monitoring", amount: 50 }],
};

beforeEach(() => {
  h.me = { id: "acc-1", role: "Accountant", status: "Active" };
  h.perms = new Set(["financials:edit", "financials:view", "clients:view"]);
  h.admin = false;
  h.created = [];
  h.updated = [];
  h.audit = [];
  h.inserted = [];
  h.deleted = [];
  h.rpcCalls = [];
  h.createResult = { id: "k-1", contract: null };
  h.tables = {
    profiles: [P("jay", "Admin", "Jay"), P("rep-1", "SalesRep", "Riya"), P("rep-2", "SalesRep", "Sam"), P("acc-1", "Accountant", "Ana"), P("portal", "ClientPortal", "Client")],
    service_contracts: [{ id: "k-1", name: "Monitoring — 200 King", sold_by: "rep-1" }],
    service_contract_assignments: [{ id: "sa-1", contract_id: "k-1", user_id: "rep-2", role: null, created_at: "2026-12-05" }],
  };
});

describe("'Sold by' on create", () => {
  it("is required — the server never assumes the person entering it sold it", async () => {
    const res = await createContractAction(INPUT as never);
    expect(res).toEqual({ ok: false, error: "Choose who sold this contract." });
    expect(h.created).toEqual([]);
  });

  it("an Accountant entering a rep's sale: the seller is sent as chosen, and the result says it isn't visible to them", async () => {
    const res = await createContractAction({ ...INPUT, soldBy: "rep-1" } as never);
    expect(h.created).toEqual([expect.objectContaining({ soldBy: "rep-1" })]);
    expect(res).toEqual({ ok: true, data: { id: "k-1", visibleToMe: false } });
  });

  it("the seller list is every active staff user (no portal logins)", async () => {
    const res = await listSellerOptionsAction();
    if (!res.ok) throw new Error(res.error);
    expect(res.data.map((p) => p.id).sort()).toEqual(["acc-1", "jay", "rep-1", "rep-2"]);
  });
});

describe("changing 'sold by' later — Admin only", () => {
  it("an Accountant changing the seller is refused and nothing is written", async () => {
    const res = await updateContractAction("k-1", { ...INPUT, soldBy: "rep-2" } as never);
    expect(res).toEqual({ ok: false, error: "Only an Admin can change who sold a contract." });
    expect(h.updated).toEqual([]);
  });

  it("an Accountant editing other fields doesn't send 'sold by' at all", async () => {
    await updateContractAction("k-1", { ...INPUT, soldBy: "rep-1" } as never);
    expect(h.updated).toEqual([expect.objectContaining({ soldBy: undefined })]);
  });

  it("an Admin can move the sale (the database audits it: changes.sold_by)", async () => {
    h.me = { id: "jay", role: "Admin", status: "Active" };
    const res = await updateContractAction("k-1", { ...INPUT, soldBy: "rep-2" } as never);
    expect(res.ok).toBe(true);
    expect(h.updated).toEqual([expect.objectContaining({ soldBy: "rep-2" })]);
    const sql = read("supabase/migrations/0148_sold_by_1_attribution.sql");
    expect(sql).toMatch(/AFTER INSERT OR UPDATE OF sold_by ON public\.service_contracts/);
  });
});

describe("contract creation is one database call", () => {
  it("sends the seller and the lines together to nx_create_service_contract", async () => {
    const actual = await vi.importActual<typeof import("@/lib/api/service-contracts")>("@/lib/api/service-contracts");
    const out = await actual.createServiceContract({ ...INPUT, soldBy: "rep-1" } as never);
    expect(out.id).toBe("k-new");
    const [fn, args] = h.rpcCalls[0] as [string, { p_contract: Record<string, unknown>; p_lines: unknown[] }];
    expect(fn).toBe("nx_create_service_contract");
    expect(args.p_contract.sold_by).toBe("rep-1");
    expect(args.p_contract).not.toHaveProperty("created_by"); // the database sets it from the session
    expect(args.p_lines).toEqual([{ description: "Monitoring", amount: 50, sort_order: 0 }]);
  });
});

describe("'Who can see this contract' — Admin only, audited, same mechanism as clients", () => {
  it("a rep calling the share endpoint directly is refused, and nothing is written", async () => {
    h.me = { id: "rep-1", role: "SalesRep", status: "Active" };
    const res = await grantContractAccessManyAction({ contractId: "k-1", entries: [{ kind: "user", id: "rep-1" }] });
    expect(res).toEqual({ ok: false, error: "Admin access required." });
    expect(h.inserted).toEqual([]);
    expect(await revokeContractAccessAction({ contractId: "k-1", assignmentId: "sa-1" })).toEqual({ ok: false, error: "Admin access required." });
    expect(h.deleted).toEqual([]);
  });

  it("an Admin shares with a person and a role in one insert, one audit row each", async () => {
    h.admin = true;
    const res = await grantContractAccessManyAction({
      contractId: "k-1",
      entries: [{ kind: "user", id: "acc-1" }, { kind: "role", id: "Accountant" }],
    });
    expect(res).toEqual({ ok: true, data: { granted: 2 } });
    expect(h.inserted).toEqual([
      ["service_contract_assignments", [
        { contract_id: "k-1", user_id: "acc-1", role: null, created_by: "jay" },
        { contract_id: "k-1", user_id: null, role: "Accountant", created_by: "jay" },
      ]],
    ]);
    expect(h.audit).toEqual([
      { type: "service_contract", id: "k-1", changes: { contract_access: { from: null, to: "granted user:acc-1" } } },
      { type: "service_contract", id: "k-1", changes: { contract_access: { from: null, to: "granted role:Accountant" } } },
    ]);
  });

  it("revoking a share is audited", async () => {
    h.admin = true;
    expect(await revokeContractAccessAction({ contractId: "k-1", assignmentId: "sa-1" })).toEqual({ ok: true, data: null });
    expect(h.deleted).toEqual([["service_contract_assignments", "sa-1"]]);
    expect(h.audit).toEqual([{ type: "service_contract", id: "k-1", changes: { contract_access: { from: "granted user:rep-2", to: null } } }]);
  });

  it("the panel shows the seller and the shares", async () => {
    h.admin = true;
    const res = await listContractAccessAction("k-1");
    if (!res.ok) throw new Error(res.error);
    expect(res.data.soldBy).toEqual({ id: "rep-1", label: "Riya" });
    expect(res.data.rows.map((r) => r.label)).toEqual(["Sam"]);
    expect(res.data.throughSitesOnly).toEqual([]);
  });

  it("SCOPE-5: people with 'See all service contracts' are listed as seeing it another way (deny beats role)", async () => {
    h.admin = true;
    h.tables.role_permission_matrix = [{ role: "Accountant", resource: "records", action: "viewAllContracts" }];
    h.tables.user_permission_overrides = [
      { user_id: "rep-2", resource: "records", action: "viewAllContracts", state: "granted", revoked_at: null },
      { user_id: "acc-1", resource: "records", action: "viewAllContracts", state: "denied", revoked_at: null },
    ];
    let res = await listContractAccessAction("k-1");
    if (!res.ok) throw new Error(res.error);
    expect(res.data.throughSitesOnly.map((p) => p.label)).toEqual(["Sam"]);
    expect(res.data.rows[0].siteNote).toMatch(/sees every contract/);
    h.tables.user_permission_overrides = [];
    res = await listContractAccessAction("k-1");
    if (!res.ok) throw new Error(res.error);
    expect(res.data.throughSitesOnly.map((p) => p.label).sort()).toEqual(["Ana"]);
  });

  it("one picker, three places: clients and contracts both render RecordAccessSection, built on the site picker's parts", () => {
    for (const f of ["components/scope/ClientAccessSection.tsx", "components/scope/ContractAccessSection.tsx"]) {
      const src = read(f);
      expect(src, f).toContain("<RecordAccessSection config={config} />");
      expect(src, f).not.toContain("PickerChip");
    }
    expect(read("components/scope/RecordAccessSection.tsx")).toContain('from "@/components/scope/AccessOptionGroup"');
    expect(read("components/scope/SiteAccessSection.tsx")).toContain('from "@/components/scope/AccessOptionGroup"');
  });
});

describe("commissioning sign-off", () => {
  it("a completed check shows who and when", () => {
    expect(signOffText({ result: "pass", completed_by: "t1", completed_at: "2026-12-05T15:30:00Z", completed_by_name: "Toni Tech" })).toMatch(/^Toni Tech · /);
  });
  it("a check completed before this was recorded says 'Not recorded' and is never given a name", () => {
    expect(signOffText({ result: "pass", completed_by: null, completed_at: null })).toBe(NOT_RECORDED);
    expect(signOffText({ result: "fail", completed_by: null, completed_at: null, completed_by_name: "Someone" })).toBe(NOT_RECORDED);
  });
  it("a pending check has no sign-off line", () => {
    expect(signOffText({ result: "pending" })).toBeNull();
  });
  it("the certificate PDF carries the sign-off column", () => {
    expect(read("components/modules/projects/CommissioningCertificate.tsx")).toContain(">Signed off</Text>");
    expect(read("lib/api/commissioning.ts")).toMatch(/signed_off: signOffText\(it\)/);
  });
});

describe("migration 0148", () => {
  const sql = read("supabase/migrations/0148_sold_by_1_attribution.sql");
  const body = sql.slice(0, sql.indexOf("-- ── Reverse"));
  const fn = body.slice(body.indexOf("FUNCTION public.nx_can_see_contract("));
  const canSee = fn.slice(0, fn.indexOf("$$;"));

  it("a contract is visible to Admin, the seller, or a share — no site, no creator, no viewAll", () => {
    expect(canSee).toMatch(/sold_by = auth\.uid\(\)/);
    expect(canSee).toMatch(/nx_visible_contract_ids\(\)/);
    expect(canSee).not.toMatch(/created_by|nx_sees_all_on_sites|site/);
    const sel = body.slice(body.indexOf("CREATE POLICY service_contracts_scope_select"), body.indexOf("CREATE POLICY service_contracts_scope_update"));
    expect(sel).not.toMatch(/created_by|nx_sees_all_on_sites|nx_can_see_site/);
  });

  it("only an Admin can change 'sold by', and only an Admin writes shares", () => {
    expect(body).toMatch(/nx_sold_by_is_admin_only[\s\S]*NOT public\.is_admin\(\)[\s\S]*RAISE EXCEPTION/);
    expect(body).toMatch(/service_contract_assignments_admin_write[\s\S]*USING \(public\.is_admin\(\)\) WITH CHECK \(public\.is_admin\(\)\)/);
  });

  it("the sign-off is stamped from the session and the clock, and nothing is backfilled", () => {
    expect(body).toMatch(/NEW\.completed_by := auth\.uid\(\); NEW\.completed_at := now\(\);/);
    expect(body).not.toMatch(/UPDATE\s+public\.(commissioning_items|service_contracts)\b/i);
    expect(body).toContain("SOLD-BY-1 check: % commissioning items were given a sign-off by the migration");
    expect(body).toContain("SOLD-BY-1 check: % contracts were given a seller by the migration");
  });
});

describe("the database check covers the brief's scenarios", () => {
  const check = read("supabase/tests/sold_by_1_check.sql");
  it.each([
    ["two reps on the same site each see only what they sold (R1)", "('r1_sees', '1')"],
    ["…(R2)", "('r2_sees', '2')"],
    ["whoever entered a contract sold by someone else doesn't see it", "('acc_sees', '3')"],
    ["holding the site isn't enough", "('tech_same_site_sees', '0')"],
    ["records·viewAll doesn't reveal another's contract", "('r2_viewall_sees_k1', '0')"],
    ["sharing reveals it to exactly that person", "('r2_after_share', '1,2')"],
    ["…and not to others", "('r1_after_r2_share', '1')"],
    ["sharing with a role", "('acc_after_role_share', '2,3')"],
    ["revoking hides it", "('r2_after_revoke', '2')"],
    ["Admin sees all", "('admin_sees_all', 'PRE+3')"],
    ["changing 'sold by' moves visibility (old seller)", "('r1_after_move', '0')"],
    ["…(new seller)", "('r2_after_move', '1')"],
    ["…and writes an audit row", "('audit_move_row', '1')"],
    ["a rep can't change the seller", "('r1_changes_seller', 'no rows')"],
    ["a sign-off records the actor", "('i1_signed_by_tech', '1')"],
    ["a forged signer is ignored", "('i2_signer_is_tech_not_forged', '1')"],
    ["only an Admin edits a sign-off", "('tech_edits_signer', 'blocked')"],
    ["an old completed check stays not recorded", "('old_item_not_recorded', '1')"],
    ["site-level visibility of checks is unchanged", "('r1_sees_whole_list', '4')"],
    ["…and someone without the site sees none", "('out_sees_none', '0')"],
  ])("%s", (_label, row) => {
    expect(check).toContain(row);
  });
});

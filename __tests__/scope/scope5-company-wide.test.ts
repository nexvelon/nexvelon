// SCOPE-5 — a company-wide level for back-office roles, and a separate switch for service
// contracts.
//
// The row-level rules are proven against the real database by
// supabase/tests/scope5_company_wide_check.sql (72 checks, rolled back): an Accountant
// with NO sites sees nothing at "own only" or "all on my sites" and every quote, client,
// site, invoice, payment, PO and project at company-wide — but not a contract another
// person sold; the switch reveals it (and revoking hides it); a rep at own only is
// unaffected; granting one person leaves their role-mates unchanged; a role baseline
// widens the role and a per-person deny beats it; a non-Admin can't grant themselves
// either cell. These tests cover the app side: the level/choice translation, the actions
// (called directly — Admin-only, audited through the permission editors, Admin targets
// refused), the banner, and guards on the migration text.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LEVELS,
  CONTRACTS_SWITCH,
  levelFrom,
  roleLevelChanges,
  userChoiceFrom,
  userOverridesFor,
  companyBannerText,
} from "@/lib/scope/record-level";
import { ALL_ACTIONS, ROLE_PERMISSIONS } from "@/lib/permissions";

const h = vi.hoisted(() => ({
  admin: true,
  matrix: {} as Record<string, string[]>,
  overrides: [] as { id: string; resource: string; action: string; state: string }[],
  profiles: {} as Record<string, { id: string; role: string }>,
  baselineCalls: [] as { role: string; resource: string; action: string; granted: boolean; actorId: string | null }[],
  setCalls: [] as { userId: string; resource: string; action: string; state: string; reason: string | null }[],
  revokeCalls: [] as { id: string }[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions/resolve", () => ({
  requireAdmin: async () => (h.admin ? { ok: true, profile: { id: "jay" } } : { ok: false, error: "Admin access required." }),
  adaptDbRole: (r: string) => r,
  resolveEffectiveForUser: async (userId: string, role: string) => {
    const s = new Set(h.matrix[role] ?? []);
    for (const o of h.overrides) if (o.state === "granted") s.add(`${o.resource}:${o.action}`);
    for (const o of h.overrides) if (o.state === "denied") s.delete(`${o.resource}:${o.action}`);
    void userId;
    return s;
  },
}));
vi.mock("@/lib/auth/profile", () => ({ getProfileByIdAdmin: async (id: string) => h.profiles[id] ?? null }));
// The REAL editors write permission_audit; here each call stands for one audit row.
vi.mock("@/lib/api/role-permissions", () => ({
  getAllRoleMatrix: async () => h.matrix,
  setRoleBaseline: vi.fn(async (i: (typeof h.baselineCalls)[number]) => {
    h.baselineCalls.push(i);
    const set = new Set(h.matrix[i.role] ?? []);
    if (i.granted) set.add(`${i.resource}:${i.action}`);
    else set.delete(`${i.resource}:${i.action}`);
    h.matrix[i.role] = [...set];
  }),
}));
vi.mock("@/lib/api/permission-overrides", () => ({
  listOverridesForUser: async () => h.overrides,
  setOverride: vi.fn(async (i: (typeof h.setCalls)[number]) => {
    h.setCalls.push(i);
    h.overrides = h.overrides.filter((o) => !(o.resource === i.resource && o.action === i.action));
    h.overrides.push({ id: `ov-${h.setCalls.length}`, resource: i.resource, action: i.action, state: i.state });
  }),
  revokeOverride: vi.fn(async (i: { id: string }) => {
    h.revokeCalls.push(i);
    h.overrides = h.overrides.filter((o) => o.id !== i.id);
  }),
}));

import {
  getUserRecordAccessAction,
  setRoleContractsSwitchAction,
  setRoleRecordLevelAction,
  setUserContractsSwitchAction,
  setUserRecordLevelAction,
} from "@/app/(app)/users/record-level-actions";

beforeEach(() => {
  h.admin = true;
  h.matrix = { Accountant: ["financials:edit"], SalesRep: ["quotes:view"], Admin: [] };
  h.overrides = [];
  h.profiles = { acc: { id: "acc", role: "Accountant" }, rep: { id: "rep", role: "SalesRep" }, jay: { id: "jay", role: "Admin" } };
  h.baselineCalls = [];
  h.setCalls = [];
  h.revokeCalls = [];
});

const MIG = readFileSync(join(process.cwd(), "supabase/migrations/0149_scope5_company_wide.sql"), "utf8");
const fn = (name: string) => {
  const start = MIG.indexOf(`FUNCTION public.${name}(`);
  return MIG.slice(start, MIG.indexOf("$$;", start));
};

describe("the level, in one place", () => {
  it("company wins over all-on-sites; neither cell is own only", () => {
    expect(levelFrom(() => false)).toBe("own");
    expect(levelFrom((a) => a === "viewAll")).toBe("sites");
    expect(levelFrom((a) => a === "viewCompany")).toBe("company");
    expect(levelFrom((a) => a === "viewAll" || a === "viewCompany")).toBe("company");
  });

  it("the switch is not part of the level", () => {
    expect(levelFrom((a) => a === "viewAllContracts")).toBe("own");
  });

  it("each level and the switch say what they reveal, and that company-wide excludes contracts", () => {
    expect(LEVELS.map((l) => l.label)).toEqual(["Own only", "All on their sites", "Company-wide"]);
    expect(LEVELS.find((l) => l.value === "sites")!.reveals).toMatch(/no sites assigned still sees nothing/);
    expect(LEVELS.find((l) => l.value === "company")!.reveals).toMatch(/no sites needed/);
    expect(CONTRACTS_SWITCH.separate).toMatch(/Company-wide does NOT include service contracts/);
  });

  it("role cell edits: only the cells that differ", () => {
    expect(roleLevelChanges(() => false, "company")).toEqual([
      { action: "viewAll", granted: true },
      { action: "viewCompany", granted: true },
    ]);
    expect(roleLevelChanges(() => true, "own")).toEqual([
      { action: "viewAll", granted: false },
      { action: "viewCompany", granted: false },
    ]);
    expect(roleLevelChanges((a) => a === "viewAll", "sites")).toEqual([]);
  });

  it("a person's choice round-trips through their overrides", () => {
    for (const c of ["default", "own", "sites", "company"] as const) {
      const o = userOverridesFor(c);
      const states = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "default")) as Record<string, "granted" | "denied">;
      expect(userChoiceFrom(states)).toBe(c);
    }
  });

  it("the new cells are never grid columns; only Warehouse and Accountant hold them by default (PERM-GRANULAR-1 Step 3)", () => {
    expect(ALL_ACTIONS).not.toContain("viewCompany");
    expect(ALL_ACTIONS).not.toContain("viewAllContracts");
    const holders = (action: string) =>
      Object.entries(ROLE_PERMISSIONS)
        .filter(([, perms]) => perms.some((p) => p.resource === "records" && p.action === action))
        .map(([role]) => role)
        .sort();
    // Jay: Accountant — company-wide plus see-all-service-contracts; Warehouse — company-wide.
    expect(holders("viewCompany")).toEqual(["Accountant", "Warehouse"]);
    expect(holders("viewAllContracts")).toEqual(["Accountant"]);
  });

  it("the banner says what company-wide shows, and whether contracts are in it", () => {
    expect(companyBannerText(false)).toMatch(/Service contracts are shown only if you sold them or they're shared with you/);
    expect(companyBannerText(true)).toMatch(/including every service contract/);
  });
});

describe("per role — Admin-only, audited, never Admin itself", () => {
  it("a non-Admin calling the endpoints directly changes nothing", async () => {
    h.admin = false;
    expect((await setRoleRecordLevelAction({ role: "Accountant", level: "company" })).ok).toBe(false);
    expect((await setRoleContractsSwitchAction({ role: "Accountant", on: true })).ok).toBe(false);
    expect((await setUserRecordLevelAction({ userId: "acc", choice: "company", reason: "x" })).ok).toBe(false);
    expect((await setUserContractsSwitchAction({ userId: "acc", state: "granted", reason: "x" })).ok).toBe(false);
    expect((await getUserRecordAccessAction("acc")).ok).toBe(false);
    expect(h.baselineCalls).toEqual([]);
    expect(h.setCalls).toEqual([]);
  });

  it("company-wide for a role writes two audited cells; back to own writes two more", async () => {
    const res = await setRoleRecordLevelAction({ role: "Accountant", level: "company" });
    expect(res).toEqual({ ok: true, data: { changed: 2 } });
    expect(h.baselineCalls.map((c) => `${c.role}:${c.resource}:${c.action}:${c.granted}:${c.actorId}`)).toEqual([
      "Accountant:records:viewAll:true:jay",
      "Accountant:records:viewCompany:true:jay",
    ]);
    await setRoleRecordLevelAction({ role: "Accountant", level: "own" });
    expect(h.baselineCalls).toHaveLength(4);
    expect(h.matrix.Accountant).toEqual(["financials:edit"]);
  });

  it("company-wide does not turn on the contract switch; the switch is its own audited cell", async () => {
    await setRoleRecordLevelAction({ role: "Accountant", level: "company" });
    expect(h.matrix.Accountant).not.toContain("records:viewAllContracts");
    const res = await setRoleContractsSwitchAction({ role: "Accountant", on: true });
    expect(res).toEqual({ ok: true, data: { changed: 1 } });
    expect(h.baselineCalls.at(-1)).toMatchObject({ role: "Accountant", action: "viewAllContracts", granted: true });
    await setRoleContractsSwitchAction({ role: "Accountant", on: false });
    expect(h.matrix.Accountant).not.toContain("records:viewAllContracts");
  });

  it("setting a level a role already has writes nothing", async () => {
    expect(await setRoleRecordLevelAction({ role: "Accountant", level: "own" })).toEqual({ ok: true, data: { changed: 0 } });
    expect(h.baselineCalls).toEqual([]);
  });

  it("Admin and unknown values are refused", async () => {
    expect((await setRoleRecordLevelAction({ role: "Admin", level: "own" })).ok).toBe(false);
    expect((await setRoleContractsSwitchAction({ role: "Admin", on: false })).ok).toBe(false);
    // @ts-expect-error — a value the UI never sends
    expect((await setRoleRecordLevelAction({ role: "Accountant", level: "everything" })).ok).toBe(false);
    expect(h.baselineCalls).toEqual([]);
  });
});

describe("per person — on top of the role, never widening the role", () => {
  it("company-wide for one person writes overrides for them only, with the reason", async () => {
    const res = await setUserRecordLevelAction({ userId: "acc", choice: "company", reason: "does the books" });
    expect(res).toEqual({ ok: true, data: { changed: 2 } });
    expect(h.setCalls.map((c) => `${c.userId}:${c.action}:${c.state}:${c.reason}`)).toEqual([
      "acc:viewAll:granted:does the books",
      "acc:viewCompany:granted:does the books",
    ]);
    expect(h.baselineCalls).toEqual([]); // the role is untouched
    expect(h.matrix.Accountant).toEqual(["financials:edit"]);
    const view = await getUserRecordAccessAction("acc");
    expect(view.ok && view.data).toMatchObject({ choice: "company", roleLevel: "own", effectiveLevel: "company", effectiveSeesAllContracts: false });
  });

  it("a reason is required to set a person's level or switch", async () => {
    expect((await setUserRecordLevelAction({ userId: "acc", choice: "company" })).ok).toBe(false);
    expect((await setUserContractsSwitchAction({ userId: "acc", state: "granted", reason: "  " })).ok).toBe(false);
    expect(h.setCalls).toEqual([]);
  });

  it("back to 'same as role' revokes their overrides (audited by revokeOverride)", async () => {
    await setUserRecordLevelAction({ userId: "acc", choice: "company", reason: "r" });
    const res = await setUserRecordLevelAction({ userId: "acc", choice: "default" });
    expect(res).toEqual({ ok: true, data: { changed: 2 } });
    expect(h.revokeCalls).toHaveLength(2);
    expect(h.overrides).toEqual([]);
  });

  it("a person can be held below their role (deny beats the role)", async () => {
    h.matrix.Accountant = ["records:viewAll", "records:viewCompany"];
    await setUserRecordLevelAction({ userId: "acc", choice: "own", reason: "temp" });
    const view = await getUserRecordAccessAction("acc");
    expect(view.ok && view.data).toMatchObject({ roleLevel: "company", choice: "own", effectiveLevel: "own" });
  });

  it("the switch per person: on, off, same as role", async () => {
    await setUserContractsSwitchAction({ userId: "acc", state: "granted", reason: "bills recurring" });
    let view = await getUserRecordAccessAction("acc");
    expect(view.ok && view.data).toMatchObject({ contracts: "granted", effectiveSeesAllContracts: true, effectiveLevel: "own" });
    await setUserContractsSwitchAction({ userId: "acc", state: "default" });
    view = await getUserRecordAccessAction("acc");
    expect(view.ok && view.data).toMatchObject({ contracts: "default", effectiveSeesAllContracts: false });
  });

  it("an Admin person, or a missing one, is refused", async () => {
    expect((await setUserRecordLevelAction({ userId: "jay", choice: "own", reason: "x" })).ok).toBe(false);
    expect((await setUserRecordLevelAction({ userId: "ghost", choice: "own", reason: "x" })).ok).toBe(false);
    expect(h.setCalls).toEqual([]);
  });
});

describe("the migration", () => {
  it("one resolver: company before sites, both through nx_has_perm (deny > grant > role)", () => {
    const r = fn("nx_record_level");
    expect(r).toMatch(/is_admin\(\) THEN 'all'/);
    expect(r.indexOf("viewCompany")).toBeLessThan(r.indexOf("'viewAll'"));
    expect(r).toMatch(/nx_has_perm\('records', 'viewCompany'\)/);
    expect(fn("nx_sees_all_on_sites")).toMatch(/nx_record_level\(\) IN \('all', 'company', 'sites'\)/);
    expect(fn("nx_sees_company_wide")).toMatch(/nx_record_level\(\) IN \('all', 'company'\)/);
  });

  it("every site-bounded check lets company-wide through without a site", () => {
    for (const f of [
      "nx_can_see_site", "nx_can_see_client", "nx_project_on_my_sites", "nx_project_child_visible",
      "nx_can_see_project", "nx_can_see_quote", "nx_can_see_job", "nx_can_see_commissioning_run",
      "nx_commissioning_run_on_my_sites", "nx_can_see_invoice", "nx_can_see_schedule_job",
      "nx_can_see_site_log", "nx_can_see_cost_center",
    ]) {
      expect(fn(f), f).toMatch(/SELECT public\.nx_sees_company_wide\(\)\s*\n?\s*OR/);
    }
  });

  it("service contracts take the switch, never the level", () => {
    expect(fn("nx_can_see_contract")).toMatch(/nx_sees_all_contracts\(\)/);
    expect(fn("nx_can_see_contract")).not.toMatch(/company_wide/);
    expect(fn("nx_sees_all_contracts")).toMatch(/is_admin\(\) OR public\.nx_has_perm\('records', 'viewAllContracts'\)/);
    const policies = MIG.slice(MIG.indexOf("DROP POLICY IF EXISTS service_contracts_scope_select"), MIG.indexOf("-- ── Existence checks"));
    expect(policies).not.toMatch(/company_wide/);
    expect(policies.match(/nx_sees_all_contracts\(\)/g)).toHaveLength(4);
  });

  it("writes no rows and grants nobody anything", () => {
    expect(MIG).not.toMatch(/INSERT INTO|UPDATE public\.|DELETE FROM|ALTER TABLE/i);
    expect(MIG).toMatch(/a role already holds a new cell/);
  });
});

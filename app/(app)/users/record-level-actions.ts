"use server";

// SCOPE-5 — set the records level (own only / all on their sites / company-wide) and the
// separate "see all service contracts" switch, per role and per person. Admin-only.
//
// No new storage: each choice is translated (lib/scope/record-level.ts) into the
// `records` cells the database's nx_record_level() reads, and written through the SAME
// editors as every other permission — setRoleBaseline / setOverride / revokeOverride —
// so every cell that changes writes its own permission_audit row (§5). The database
// refuses these writes from anyone but an Admin as well (0143), so calling the
// endpoints directly changes nothing for a non-Admin.

import { revalidatePath } from "next/cache";
import { requireAdmin, adaptDbRole, resolveEffectiveForUser } from "@/lib/permissions/resolve";
import { getProfileByIdAdmin } from "@/lib/auth/profile";
import { getAllRoleMatrix, setRoleBaseline } from "@/lib/api/role-permissions";
import { listOverridesForUser, setOverride, revokeOverride } from "@/lib/api/permission-overrides";
import { ALL_ROLES } from "@/lib/permissions";
import {
  CONTRACTS_CELL,
  LEVEL_CELL,
  levelFrom,
  roleLevelChanges,
  userChoiceFrom,
  userOverridesFor,
  type LevelCell,
  type OverrideTarget,
  type RecordLevel,
  type UserLevelChoice,
} from "@/lib/scope/record-level";
import type { Action } from "@/lib/permissions";
import type { Role } from "@/lib/types";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const LEVELS: RecordLevel[] = ["own", "sites", "company"];
const CHOICES: UserLevelChoice[] = ["default", ...LEVELS];
const TARGETS: OverrideTarget[] = ["default", "granted", "denied"];
const ADMIN_ALWAYS = "Admins always see every record. There is nothing to set for them.";

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : "Couldn't save. Nothing was changed." };
}

function revalidate() {
  revalidatePath("/users");
}

// ── Roles ──────────────────────────────────────────────────────────────────────

export interface RoleRecordAccess {
  level: RecordLevel;
  seesAllContracts: boolean;
}

export async function getRoleRecordAccessAction(role: Role): Promise<Result<RoleRecordAccess>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  try {
    const held = new Set((await getAllRoleMatrix())[role] ?? []);
    const can = (a: Action) => held.has(`records:${a}`);
    return { ok: true, data: { level: levelFrom(can), seesAllContracts: can(CONTRACTS_CELL) } };
  } catch (e) {
    return fail(e);
  }
}

export async function setRoleRecordLevelAction(input: { role: Role; level: RecordLevel }): Promise<Result<{ changed: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  if (!ALL_ROLES.includes(input.role)) return { ok: false, error: "Unknown role." };
  if (input.role === "Admin") return { ok: false, error: ADMIN_ALWAYS };
  if (!LEVELS.includes(input.level)) return { ok: false, error: "Unknown level." };
  try {
    const held = new Set((await getAllRoleMatrix())[input.role] ?? []);
    const changes = roleLevelChanges((a) => held.has(`records:${a}`), input.level);
    for (const c of changes) {
      // setRoleBaseline writes the permission_audit row for each cell.
      await setRoleBaseline({ role: input.role, resource: "records", action: c.action, granted: c.granted, actorId: gate.profile.id });
    }
    revalidate();
    return { ok: true, data: { changed: changes.length } };
  } catch (e) {
    return fail(e);
  }
}

export async function setRoleContractsSwitchAction(input: { role: Role; on: boolean }): Promise<Result<{ changed: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  if (!ALL_ROLES.includes(input.role)) return { ok: false, error: "Unknown role." };
  if (input.role === "Admin") return { ok: false, error: ADMIN_ALWAYS };
  try {
    const held = new Set((await getAllRoleMatrix())[input.role] ?? []).has(`records:${CONTRACTS_CELL}`);
    if (held === input.on) return { ok: true, data: { changed: 0 } };
    await setRoleBaseline({ role: input.role, resource: "records", action: CONTRACTS_CELL, granted: input.on, actorId: gate.profile.id });
    revalidate();
    return { ok: true, data: { changed: 1 } };
  } catch (e) {
    return fail(e);
  }
}

// ── One person ─────────────────────────────────────────────────────────────────

export interface UserRecordAccess {
  role: Role;
  /** What their role gives. */
  roleLevel: RecordLevel;
  roleSeesAllContracts: boolean;
  /** Their own setting, on top of the role. */
  choice: UserLevelChoice;
  contracts: OverrideTarget;
  /** What actually applies (role + overrides, deny > grant). */
  effectiveLevel: RecordLevel;
  effectiveSeesAllContracts: boolean;
}

async function loadTarget(userId: string) {
  const profile = await getProfileByIdAdmin(userId);
  if (!profile) return null;
  return { profile, role: adaptDbRole(profile.role) };
}

export async function getUserRecordAccessAction(userId: string): Promise<Result<UserRecordAccess>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  try {
    if (!userId) return { ok: false, error: "No user specified." };
    const t = await loadTarget(userId);
    if (!t) return { ok: false, error: "User not found." };
    const [matrix, overrides, effective] = await Promise.all([
      getAllRoleMatrix(),
      listOverridesForUser(userId),
      resolveEffectiveForUser(userId, t.role),
    ]);
    const roleHeld = new Set(matrix[t.role] ?? []);
    const mine = new Map(
      overrides.filter((o) => o.resource === "records").map((o) => [o.action, o.state as "granted" | "denied"])
    );
    return {
      ok: true,
      data: {
        role: t.role,
        roleLevel: levelFrom((a) => roleHeld.has(`records:${a}`)),
        roleSeesAllContracts: roleHeld.has(`records:${CONTRACTS_CELL}`),
        choice: userChoiceFrom({ viewAll: mine.get(LEVEL_CELL.sites), viewCompany: mine.get(LEVEL_CELL.company) }),
        contracts: mine.get(CONTRACTS_CELL) ?? "default",
        effectiveLevel: levelFrom((a) => effective.has(`records:${a}`)),
        effectiveSeesAllContracts: effective.has(`records:${CONTRACTS_CELL}`),
      },
    };
  } catch (e) {
    return fail(e);
  }
}

/** Bring one `records` cell's override to `target`, through the audited editors. */
async function applyOverride(
  userId: string,
  action: LevelCell | typeof CONTRACTS_CELL,
  target: OverrideTarget,
  current: { id: string; state: string } | undefined,
  reason: string | null,
  actorId: string
): Promise<boolean> {
  if (target === "default") {
    if (!current) return false;
    await revokeOverride({ id: current.id, actorId });
    return true;
  }
  if (current?.state === target) return false;
  await setOverride({ userId, resource: "records", action, state: target, reason, actorId });
  return true;
}

async function checkPerson(userId: string, reasonNeeded: boolean, reason: string | undefined) {
  if (!userId) return { ok: false as const, error: "No user specified." };
  const t = await loadTarget(userId);
  if (!t) return { ok: false as const, error: "User not found." };
  if (t.role === "Admin") return { ok: false as const, error: ADMIN_ALWAYS };
  if (reasonNeeded && !reason?.trim()) return { ok: false as const, error: "A reason is required (it goes in the permission history)." };
  return { ok: true as const };
}

export async function setUserRecordLevelAction(input: {
  userId: string;
  choice: UserLevelChoice;
  reason?: string;
}): Promise<Result<{ changed: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  if (!CHOICES.includes(input.choice)) return { ok: false, error: "Unknown level." };
  try {
    const ok = await checkPerson(input.userId, input.choice !== "default", input.reason);
    if (!ok.ok) return ok;
    const overrides = await listOverridesForUser(input.userId);
    const want = userOverridesFor(input.choice);
    let changed = 0;
    for (const action of Object.keys(want) as LevelCell[]) {
      const current = overrides.find((o) => o.resource === "records" && o.action === action);
      if (await applyOverride(input.userId, action, want[action], current, input.reason?.trim() ?? null, gate.profile.id)) changed++;
    }
    revalidate();
    return { ok: true, data: { changed } };
  } catch (e) {
    return fail(e);
  }
}

export async function setUserContractsSwitchAction(input: {
  userId: string;
  state: OverrideTarget;
  reason?: string;
}): Promise<Result<{ changed: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return gate;
  if (!TARGETS.includes(input.state)) return { ok: false, error: "Unknown setting." };
  try {
    const ok = await checkPerson(input.userId, input.state !== "default", input.reason);
    if (!ok.ok) return ok;
    const overrides = await listOverridesForUser(input.userId);
    const current = overrides.find((o) => o.resource === "records" && o.action === CONTRACTS_CELL);
    const changed = (await applyOverride(input.userId, CONTRACTS_CELL, input.state, current, input.reason?.trim() ?? null, gate.profile.id)) ? 1 : 0;
    revalidate();
    return { ok: true, data: { changed } };
  } catch (e) {
    return fail(e);
  }
}

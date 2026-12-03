// PERM-FIX-1 — the ONE list of roles for the Users & Permissions page. The Roles
// tab, the Permissions Matrix tab, the Role Baselines tab, the users filter and
// the invite dialog (client) and inviteUserAction (server) all read it, so they
// can't disagree again.
//
// A role is REAL when the enforced permission matrix (lib/permissions.ts
// ALL_ROLES, seeded into role_permission_matrix) has its own row of grants.
// There are 8. The database's role enum has 3 more values that have NO grants
// of their own. The app treats them as another role (lib/auth/normalize-role.ts),
// so inviting someone "as" one of them would silently give them a different
// role's permissions. They are NOT offered for invitation; they're listed with
// what's missing so nobody is surprised by a user who already holds one.

import { ALL_ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/permissions";
import { normalizeDbRole } from "@/lib/auth/normalize-role";
import type { Role } from "@/lib/types";
import type { DbProfile, DbRole } from "@/lib/types/database";

/** The real roles, in display order. Every one is invitable. */
export const REAL_ROLES: readonly Role[] = ALL_ROLES;

export interface RoleOption {
  value: Role;
  label: string;
  description: string;
}

/** What the invite dialog offers, and what inviteUserAction accepts. */
export const INVITABLE_ROLES: readonly RoleOption[] = REAL_ROLES.map((r) => ({
  value: r,
  label: ROLE_LABELS[r],
  description: ROLE_DESCRIPTIONS[r],
}));

export function isInvitableRole(role: string | null | undefined): role is Role {
  return !!role && (REAL_ROLES as readonly string[]).includes(role);
}

/** DB role values with no permissions of their own, and what they get instead. */
export const NAME_ONLY_ROLES: readonly { value: DbRole; label: string; usesPermissionsOf: Role; missing: string }[] = [
  {
    value: "LeadTechnician",
    label: "Lead Technician",
    usesPermissionsOf: "Technician",
    missing: "No permissions of its own yet; anyone holding it gets Technician's.",
  },
  {
    value: "Dispatcher",
    label: "Dispatcher",
    usesPermissionsOf: "ProjectManager",
    missing: "No permissions of its own yet; anyone holding it gets Project Manager's.",
  },
  {
    value: "ClientPortal",
    label: "Client Portal",
    usesPermissionsOf: "ViewOnly",
    missing: "Reserved for a future client-facing portal login; not a staff role, gets View Only's.",
  },
];

/**
 * Users per real role, counted from the role actually stored on each profile
 * (profiles.role), via the same mapping the server uses to decide permissions.
 * A Lead Technician is counted under Technician because that's whose
 * permissions they have. Terminated users hold no access and aren't counted.
 */
export function countUsersByRole(profiles: Pick<DbProfile, "role" | "status">[]): Record<Role, number> {
  const counts = Object.fromEntries(REAL_ROLES.map((r) => [r, 0])) as Record<Role, number>;
  for (const p of profiles) {
    if (p.status === "Terminated") continue;
    counts[normalizeDbRole(p.role)] += 1;
  }
  return counts;
}

/** How many of a role's users hold a name-only DB role (shown beside the count). */
export function aliasHoldersByRole(
  profiles: Pick<DbProfile, "role" | "status">[]
): Partial<Record<Role, { label: string; count: number }[]>> {
  const out: Partial<Record<Role, { label: string; count: number }[]>> = {};
  for (const a of NAME_ONLY_ROLES) {
    const n = profiles.filter((p) => p.status !== "Terminated" && p.role === a.value).length;
    if (n > 0) (out[a.usesPermissionsOf] ??= []).push({ label: a.label, count: n });
  }
  return out;
}

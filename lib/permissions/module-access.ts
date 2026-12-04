import "server-only";

// PERM-ENFORCE-1 — the server side of NAV-1's page gate. Every server action a
// browser can call checks the SAME permission as the page it belongs to, with the
// same rule (lib/nav/modules.ts canSeeModule) and the same DB-resolved
// permissions (role matrix + per-user overrides) — so a module hidden from the
// sidebar can't be reached with a direct request either.
//
// Refusals are a clean { ok: false, error } — never a throw, never an empty
// success that reads like "no data".
//
// Rows are still limited by the database (SCOPE-1 sites, SCOPE-2 ownership): these
// checks decide whether the caller may use the module at all.

import { can } from "@/lib/permissions/resolve";
import { getCurrentProfile } from "@/lib/auth/profile";
import { APP_MODULES } from "@/lib/nav/modules";
import type { Action, Resource } from "@/lib/permissions";

import type { Refusal } from "@/lib/permissions/refusal";
export type { Refusal };

const LABEL: Partial<Record<Resource, string>> = Object.fromEntries(
  APP_MODULES.map((m) => [m.resource, m.label])
);
// Resources shared by several modules get a neutral name.
LABEL.clients = "Clients";
LABEL.financials = "Financials";

export const NOT_SIGNED_IN: Refusal = { ok: false, error: "You're not signed in." };

export function moduleRefusal(resource: Resource): Refusal {
  return { ok: false, error: `You don't have access to ${LABEL[resource] ?? resource}.` };
}

function isActiveAdmin(p: { role: string; status: string }): boolean {
  return p.role === "Admin" && p.status === "Active";
}

/** Signed in, nothing more — for the caller's own data and shared reference lists. */
export async function requireSignedIn(): Promise<Refusal | null> {
  return (await getCurrentProfile()) ? null : NOT_SIGNED_IN;
}

/**
 * The caller may use the module governed by `resource` (its :view permission —
 * what the page gate checks; same rule as lib/nav/modules.ts canSeeModule: an
 * Active Admin always may). Optionally also require a finer action (e.g.
 * inventory:create) in the same call. `can` is the DB-resolved check (role matrix
 * + per-user overrides), cached per request.
 */
export async function requireModule(
  resource: Resource,
  also?: { resource: Resource; action: Action }
): Promise<Refusal | null> {
  const me = await getCurrentProfile();
  if (!me) return NOT_SIGNED_IN;
  if (isActiveAdmin(me)) return null;
  if (!(await can(resource, "view"))) return moduleRefusal(resource);
  if (also && !(await can(also.resource, also.action))) {
    return { ok: false, error: "You don't have permission to do that." };
  }
  return null;
}

/** The caller may use at least one of these modules (a read shared across modules). */
export async function requireAnyModule(resources: Resource[]): Promise<Refusal | null> {
  const me = await getCurrentProfile();
  if (!me) return NOT_SIGNED_IN;
  if (isActiveAdmin(me)) return null;
  for (const r of resources) if (await can(r, "view")) return null;
  return moduleRefusal(resources[0]);
}

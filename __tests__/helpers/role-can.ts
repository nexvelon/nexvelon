// PERM-ENFORCE-1 test helper — answers `can(resource, action)` from the mocked
// signed-in profile's role, using the role matrix in code (which equals the DB
// baseline, per the parity test). Use it in a "@/lib/permissions/resolve" mock
// for anything a test doesn't control explicitly.
import { hasPermission, type Action, type Resource } from "@/lib/permissions";
import { getCurrentProfile } from "@/lib/auth/profile";
import { normalizeDbRole } from "@/lib/auth/normalize-role";

export async function roleCan(resource: string, action: string): Promise<boolean> {
  const me = await getCurrentProfile();
  if (!me) return false;
  return hasPermission(normalizeDbRole(me.role), resource as Resource, action as Action);
}

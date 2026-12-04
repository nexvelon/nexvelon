"use server";

// SCOPE-1 — "Who can see this site": Admin-only grant / revoke of a site to a
// user or a role. Each change writes a §5 activity row on the site
// (changes.site_access { from, to }), so the site's timeline shows who granted
// or removed access and when.
//
// SCOPE-1B — several people and roles are granted in ONE action
// (grantSiteAccessManyAction): one INSERT of all the rows, so either every grant
// lands or none does, then one audit row per grant. The single grant is the same
// action with one entry, so both write identical rows.

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/permissions/resolve";
import { logActivity } from "@/lib/api/activity-log";
import { REAL_ROLES } from "@/lib/permissions/roles";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import { validateBatch, type Entry } from "@/lib/scope/site-access-picker";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

interface SiteAccessRow {
  id: string;
  userId: string | null;
  role: Role | null;
  label: string;
  createdAt: string;
}

interface SiteAccessData {
  rows: SiteAccessRow[];
  /** Active non-Admin users who could be granted (Admins already see everything). */
  users: { id: string; label: string; role: string; roleLabel: string }[];
  /** Every non-Admin role, with how many active people hold it today. */
  roles: { value: Role; label: string; count: number }[];
}

function personLabel(p: { display_name: string | null; first_name: string | null; last_name: string | null; email: string | null }) {
  return p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email || "Unnamed user";
}

export async function listSiteAccessAction(siteId: string): Promise<Result<SiteAccessData>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const [{ data: rows, error }, { data: people, error: pErr }] = await Promise.all([
    supabase.from("site_assignments").select("id, user_id, role, created_at").eq("site_id", siteId).order("created_at"),
    supabase.from("profiles").select("id, display_name, first_name, last_name, email, role, status").eq("status", "Active"),
  ]);
  if (error || pErr) return { ok: false, error: "Couldn't load who can see this site." };
  const byId = new Map((people ?? []).map((p) => [p.id as string, p]));
  return {
    ok: true,
    data: {
      rows: (rows ?? []).map((r) => {
        const p = r.user_id ? byId.get(r.user_id as string) : null;
        return {
          id: r.id as string,
          userId: (r.user_id as string) ?? null,
          role: (r.role as Role) ?? null,
          label: r.role ? ROLE_LABELS[r.role as Role] ?? String(r.role) : p ? personLabel(p as never) : "A user who is no longer active",
          createdAt: r.created_at as string,
        };
      }),
      users: (people ?? [])
        .filter((p) => p.role !== "Admin")
        .map((p) => ({
          id: p.id as string,
          label: personLabel(p as never),
          role: p.role as string,
          roleLabel: ROLE_LABELS[p.role as Role] ?? String(p.role),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      // A role grant matches profiles.role exactly (nx_visible_site_ids), so the
      // count is active profiles with exactly that role value.
      roles: REAL_ROLES.filter((r) => r !== "Admin").map((r) => ({
        value: r,
        label: ROLE_LABELS[r],
        count: (people ?? []).filter((p) => p.role === r).length,
      })),
    },
  };
}

async function siteName(supabase: Awaited<ReturnType<typeof createClient>>, siteId: string) {
  const { data } = await supabase.from("sites").select("name").eq("id", siteId).maybeSingle();
  return (data?.name as string | undefined) ?? null;
}

export async function grantSiteAccessManyAction(input: {
  siteId: string;
  entries: Entry[];
}): Promise<Result<{ granted: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const [{ data: existing, error: eErr }, { data: active, error: aErr }] = await Promise.all([
    supabase.from("site_assignments").select("user_id, role").eq("site_id", input.siteId),
    supabase.from("profiles").select("id, role").eq("status", "Active"),
  ]);
  if (eErr || aErr) return { ok: false, error: "Couldn't check who can see this site. Nothing was granted." };
  const checked = validateBatch({
    entries: input.entries,
    granted: (existing ?? []).map((g) => ({ userId: (g.user_id as string) ?? null, role: (g.role as string) ?? null })),
    validRoles: REAL_ROLES,
    // Admins already see everything, so they aren't offered and can't be granted.
    activeUserIds: new Set((active ?? []).filter((p) => p.role !== "Admin").map((p) => p.id as string)),
  });
  if (!checked.ok) return { ok: false, error: checked.error };

  // ONE statement: all rows or none (a duplicate from a concurrent grant fails the lot).
  const { error } = await supabase
    .from("site_assignments")
    .insert(checked.rows.map((r) => ({ site_id: input.siteId, ...r, created_by: gate.profile.id })));
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Someone chosen can already see this site. Nothing was granted." };
    return { ok: false, error: "Couldn't grant access. Nothing was granted." };
  }

  // §5 — one audit row per grant.
  const entityLabel = await siteName(supabase, input.siteId);
  for (const r of checked.rows) {
    const label = r.role ? `role:${r.role}` : `user:${r.user_id}`;
    await logActivity("site", input.siteId, "update", { site_access: { from: null, to: `granted ${label}` } }, { entityLabel });
  }
  revalidatePath(`/sites/${input.siteId}`);
  return { ok: true, data: { granted: checked.rows.length } };
}

/** One person or one role — the same path as a batch of one. */
export async function grantSiteAccessAction(input: {
  siteId: string;
  userId?: string | null;
  role?: Role | null;
}): Promise<Result<{ granted: number }>> {
  const userId = input.userId || null;
  const role = input.role || null;
  if ((userId === null) === (role === null)) {
    const gate = await requireAdmin();
    if (!gate.ok) return { ok: false, error: gate.error };
    return { ok: false, error: "Choose one person or one role." };
  }
  return grantSiteAccessManyAction({
    siteId: input.siteId,
    entries: [userId ? { kind: "user", id: userId } : { kind: "role", id: role as string }],
  });
}

export async function revokeSiteAccessAction(input: { siteId: string; assignmentId: string }): Promise<Result<null>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const { data: prior } = await supabase
    .from("site_assignments")
    .select("id, user_id, role")
    .eq("id", input.assignmentId)
    .eq("site_id", input.siteId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "That access was already removed." };
  const { error } = await supabase.from("site_assignments").delete().eq("id", input.assignmentId);
  if (error) return { ok: false, error: "Couldn't remove access. Nothing was changed." };
  const label = prior.role ? `role:${prior.role}` : `user:${prior.user_id}`;
  await logActivity("site", input.siteId, "update", { site_access: { from: `granted ${label}`, to: null } }, {
    entityLabel: await siteName(supabase, input.siteId),
  });
  revalidatePath(`/sites/${input.siteId}`);
  return { ok: true, data: null };
}

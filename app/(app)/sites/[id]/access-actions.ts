"use server";

// SCOPE-1 — "Who can see this site": Admin-only grant / revoke of a site to a
// user or a role. Each change writes a §5 activity row on the site
// (changes.site_access { from, to }), so the site's timeline shows who granted
// or removed access and when.

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/permissions/resolve";
import { logActivity } from "@/lib/api/activity-log";
import { REAL_ROLES } from "@/lib/permissions/roles";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";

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
  users: { id: string; label: string }[];
  roles: { value: Role; label: string }[];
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
        .map((p) => ({ id: p.id as string, label: personLabel(p as never) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      roles: REAL_ROLES.filter((r) => r !== "Admin").map((r) => ({ value: r, label: ROLE_LABELS[r] })),
    },
  };
}

async function siteName(supabase: Awaited<ReturnType<typeof createClient>>, siteId: string) {
  const { data } = await supabase.from("sites").select("name").eq("id", siteId).maybeSingle();
  return (data?.name as string | undefined) ?? null;
}

export async function grantSiteAccessAction(input: {
  siteId: string;
  userId?: string | null;
  role?: Role | null;
}): Promise<Result<{ id: string }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const userId = input.userId || null;
  const role = input.role || null;
  if ((userId === null) === (role === null)) return { ok: false, error: "Choose one person or one role." };
  if (role && (role === "Admin" || !REAL_ROLES.includes(role))) {
    return { ok: false, error: "Admins already see every site; choose another role." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("site_assignments")
    .insert({ site_id: input.siteId, user_id: userId, role, created_by: gate.profile.id })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return { ok: false, error: "They can already see this site." };
    return { ok: false, error: "Couldn't grant access. Nothing was changed." };
  }
  const label = role ? `role:${role}` : `user:${userId}`;
  await logActivity("site", input.siteId, "update", { site_access: { from: null, to: `granted ${label}` } }, {
    entityLabel: await siteName(supabase, input.siteId),
  });
  revalidatePath(`/sites/${input.siteId}`);
  return { ok: true, data: { id: data.id as string } };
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

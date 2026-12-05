"use server";

// SCOPE-4 — "Who can see this client": Admin-only grant / removal of a client to a
// person or a role, the same shape as "Who can see this site" (SCOPE-1B). Each
// change writes a §5 activity row on the client (changes.client_access { from, to }).
//
// A client is visible through a client grant OR any site under it the person holds,
// so the list also reports, per row, the sites that would still show it — Jay
// shouldn't have to work out why a removal appears to do nothing (§2.8).
//
// The database refuses a non-Admin write to client_assignments regardless (0147);
// requireAdmin here is the friendly refusal, not the only one.

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/permissions/resolve";
import { logActivity } from "@/lib/api/activity-log";
import { REAL_ROLES } from "@/lib/permissions/roles";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import { validateBatch, type Entry } from "@/lib/scope/site-access-picker";
import { seenThroughSitesOnly, siteReachNote, type SiteGrant } from "@/lib/scope/client-access";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

interface ClientAccessRow {
  id: string;
  userId: string | null;
  role: Role | null;
  label: string;
  createdAt: string;
  /** e.g. "also sees this client through 2 assigned sites"; null when removing really removes. */
  siteNote: string | null;
}

export interface ClientAccessData {
  rows: ClientAccessRow[];
  users: { id: string; label: string; role: string; roleLabel: string }[];
  roles: { value: Role; label: string; count: number }[];
  /** Active people who see this client only through its sites (no client grant). */
  throughSitesOnly: { id: string; label: string; sites: number }[];
  /** Who entered the client — a record only; it grants nothing. */
  createdBy: { label: string; at: string } | null;
}

type Person = { id: string; display_name: string | null; first_name: string | null; last_name: string | null; email: string | null; role: string; status: string };

function personLabel(p: Pick<Person, "display_name" | "first_name" | "last_name" | "email">) {
  return p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email || "Unnamed user";
}

export async function listClientAccessAction(clientId: string): Promise<Result<ClientAccessData>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const [{ data: rows, error }, { data: people, error: pErr }, { data: client, error: cErr }, { data: sites, error: sErr }] =
    await Promise.all([
      supabase.from("client_assignments").select("id, user_id, role, created_at").eq("client_id", clientId).order("created_at"),
      supabase.from("profiles").select("id, display_name, first_name, last_name, email, role, status"),
      supabase.from("clients").select("created_by, created_at").eq("id", clientId).maybeSingle(),
      supabase.from("sites").select("id").eq("client_id", clientId),
    ]);
  if (error || pErr || cErr || sErr) return { ok: false, error: "Couldn't load who can see this client." };

  const siteIds = (sites ?? []).map((s) => s.id as string);
  let siteGrants: SiteGrant[] = [];
  if (siteIds.length > 0) {
    const { data: sg, error: sgErr } = await supabase
      .from("site_assignments")
      .select("site_id, user_id, role")
      .in("site_id", siteIds);
    if (sgErr) return { ok: false, error: "Couldn't load who can see this client." };
    siteGrants = (sg ?? []).map((g) => ({ siteId: g.site_id as string, userId: (g.user_id as string) ?? null, role: (g.role as string) ?? null }));
  }

  const all = (people ?? []) as Person[];
  const active = all.filter((p) => p.status === "Active").map((p) => ({ id: p.id, label: personLabel(p), role: p.role }));
  const byId = new Map(all.map((p) => [p.id, p]));
  const grants = (rows ?? []).map((r) => ({ userId: (r.user_id as string) ?? null, role: (r.role as string) ?? null }));
  const creator = client?.created_by ? byId.get(client.created_by as string) : null;

  return {
    ok: true,
    data: {
      rows: (rows ?? []).map((r) => {
        const p = r.user_id ? byId.get(r.user_id as string) : null;
        const row = { userId: (r.user_id as string) ?? null, role: (r.role as string) ?? null };
        return {
          id: r.id as string,
          userId: row.userId,
          role: (row.role as Role) ?? null,
          label: row.role
            ? ROLE_LABELS[row.role as Role] ?? row.role
            : p && p.status === "Active"
              ? personLabel(p)
              : "A user who is no longer active",
          createdAt: r.created_at as string,
          siteNote: siteReachNote(row, siteGrants, active),
        };
      }),
      users: active
        .filter((p) => p.role !== "Admin")
        .map((p) => ({ id: p.id, label: p.label, role: p.role, roleLabel: ROLE_LABELS[p.role as Role] ?? p.role }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      roles: REAL_ROLES.filter((r) => r !== "Admin").map((r) => ({
        value: r,
        label: ROLE_LABELS[r],
        count: active.filter((p) => p.role === r).length,
      })),
      throughSitesOnly: seenThroughSitesOnly(active, grants, siteGrants),
      createdBy: client?.created_by
        ? { label: creator ? personLabel(creator) : "A user who no longer exists", at: client.created_at as string }
        : null,
    },
  };
}

async function clientName(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const { data } = await supabase.from("clients").select("name").eq("id", clientId).maybeSingle();
  return (data?.name as string | undefined) ?? null;
}

export async function grantClientAccessManyAction(input: {
  clientId: string;
  entries: Entry[];
}): Promise<Result<{ granted: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const [{ data: existing, error: eErr }, { data: active, error: aErr }] = await Promise.all([
    supabase.from("client_assignments").select("user_id, role").eq("client_id", input.clientId),
    supabase.from("profiles").select("id, role").eq("status", "Active"),
  ]);
  if (eErr || aErr) return { ok: false, error: "Couldn't check who can see this client. Nothing was granted." };
  const checked = validateBatch({
    entries: input.entries,
    granted: (existing ?? []).map((g) => ({ userId: (g.user_id as string) ?? null, role: (g.role as string) ?? null })),
    validRoles: REAL_ROLES,
    activeUserIds: new Set((active ?? []).filter((p) => p.role !== "Admin").map((p) => p.id as string)),
    thing: "client",
  });
  if (!checked.ok) return { ok: false, error: checked.error };

  // ONE statement: all rows or none.
  const { error } = await supabase
    .from("client_assignments")
    .insert(checked.rows.map((r) => ({ client_id: input.clientId, ...r, created_by: gate.profile.id })));
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Someone chosen can already see this client. Nothing was granted." };
    return { ok: false, error: "Couldn't grant access. Nothing was granted." };
  }

  // §5 — one audit row per grant.
  const entityLabel = await clientName(supabase, input.clientId);
  for (const r of checked.rows) {
    const label = r.role ? `role:${r.role}` : `user:${r.user_id}`;
    await logActivity("client", input.clientId, "update", { client_access: { from: null, to: `granted ${label}` } }, { entityLabel });
  }
  revalidatePath(`/clients/${input.clientId}`);
  return { ok: true, data: { granted: checked.rows.length } };
}

export async function revokeClientAccessAction(input: { clientId: string; assignmentId: string }): Promise<Result<null>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const { data: prior } = await supabase
    .from("client_assignments")
    .select("id, user_id, role")
    .eq("id", input.assignmentId)
    .eq("client_id", input.clientId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "That access was already removed." };
  const { error } = await supabase.from("client_assignments").delete().eq("id", input.assignmentId);
  if (error) return { ok: false, error: "Couldn't remove access. Nothing was changed." };
  const label = prior.role ? `role:${prior.role}` : `user:${prior.user_id}`;
  await logActivity("client", input.clientId, "update", { client_access: { from: `granted ${label}`, to: null } }, {
    entityLabel: await clientName(supabase, input.clientId),
  });
  revalidatePath(`/clients/${input.clientId}`);
  return { ok: true, data: null };
}

import "server-only";

// One server-side mechanism for per-record grants (SCOPE-4 clients, SOLD-BY-1 service
// contracts): a table of rows "this record → one person OR one role", Admin-only writes
// (requireAdmin here; the table's row security refuses anyone else regardless), granted
// in one all-or-nothing insert, one §5 activity row per grant and per removal.
//
// To serve another record type: a <thing>_assignments table with the same shape and
// policies, an nx_visible_<thing>_ids() resolver in its visibility rule, and a config.

import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/permissions/resolve";
import { logActivity } from "@/lib/api/activity-log";
import type { ActivityEntityType } from "@/lib/types/database";
import { REAL_ROLES } from "@/lib/permissions/roles";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import { validateBatch, type AccessThing, type Entry } from "@/lib/scope/site-access-picker";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface RecordGrantConfig {
  /** e.g. "client_assignments" */
  table: string;
  /** e.g. "client_id" */
  fk: string;
  /** The record table + its label column, for the audit row's label. */
  recordTable: string;
  labelColumn: string;
  thing: AccessThing;
  /** activity_log entity type + the changes key (client_access / contract_access). */
  entityType: ActivityEntityType;
  changesKey: string;
  /** Page to revalidate. */
  path: (id: string) => string;
}

export type Person = {
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  role: string;
  status: string;
};

export function personLabel(p: Pick<Person, "display_name" | "first_name" | "last_name" | "email">) {
  return p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email || "Unnamed user";
}

/** Grant rows + the picker's people and roles. The caller adds record-specific extras. */
export async function listRecordGrants(cfg: RecordGrantConfig, recordId: string) {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false as const, error: gate.error };
  const supabase = await createClient();
  const [{ data: rows, error }, { data: people, error: pErr }] = await Promise.all([
    supabase.from(cfg.table).select("id, user_id, role, created_at").eq(cfg.fk, recordId).order("created_at"),
    supabase.from("profiles").select("id, display_name, first_name, last_name, email, role, status"),
  ]);
  if (error || pErr) return { ok: false as const, error: `Couldn't load who can see this ${cfg.thing}.` };
  const all = (people ?? []) as Person[];
  const byId = new Map(all.map((p) => [p.id, p]));
  const active = all.filter((p) => p.status === "Active");
  return {
    ok: true as const,
    supabase,
    all,
    active: active.map((p) => ({ id: p.id, label: personLabel(p), role: p.role })),
    rows: (rows ?? []).map((r) => {
      const p = r.user_id ? byId.get(r.user_id as string) : null;
      const role = (r.role as string) ?? null;
      return {
        id: r.id as string,
        userId: (r.user_id as string) ?? null,
        role,
        label: role
          ? ROLE_LABELS[role as Role] ?? role
          : p && p.status === "Active"
            ? personLabel(p)
            : "A user who is no longer active",
        createdAt: r.created_at as string,
      };
    }),
    users: active
      .filter((p) => p.role !== "Admin")
      .map((p) => ({ id: p.id, label: personLabel(p), role: p.role, roleLabel: ROLE_LABELS[p.role as Role] ?? p.role }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    roles: REAL_ROLES.filter((r) => r !== "Admin").map((r) => ({
      value: r as string,
      label: ROLE_LABELS[r],
      count: active.filter((p) => p.role === r).length,
    })),
  };
}

async function recordLabel(supabase: Awaited<ReturnType<typeof createClient>>, cfg: RecordGrantConfig, id: string) {
  const { data } = await supabase.from(cfg.recordTable).select(cfg.labelColumn).eq("id", id).maybeSingle();
  return ((data as Record<string, unknown> | null)?.[cfg.labelColumn] as string | undefined) ?? null;
}

export async function grantRecordAccess(
  cfg: RecordGrantConfig,
  recordId: string,
  entries: Entry[],
  revalidate: (path: string) => void
): Promise<Result<{ granted: number }>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const [{ data: existing, error: eErr }, { data: active, error: aErr }] = await Promise.all([
    supabase.from(cfg.table).select("user_id, role").eq(cfg.fk, recordId),
    supabase.from("profiles").select("id, role").eq("status", "Active"),
  ]);
  if (eErr || aErr) return { ok: false, error: `Couldn't check who can see this ${cfg.thing}. Nothing was granted.` };
  const checked = validateBatch({
    entries,
    granted: (existing ?? []).map((g) => ({ userId: (g.user_id as string) ?? null, role: (g.role as string) ?? null })),
    validRoles: REAL_ROLES,
    activeUserIds: new Set((active ?? []).filter((p) => p.role !== "Admin").map((p) => p.id as string)),
    thing: cfg.thing,
  });
  if (!checked.ok) return { ok: false, error: checked.error };

  // ONE statement: all rows or none.
  const { error } = await supabase
    .from(cfg.table)
    .insert(checked.rows.map((r) => ({ [cfg.fk]: recordId, ...r, created_by: gate.profile.id })));
  if (error) {
    if (error.code === "23505") return { ok: false, error: `Someone chosen can already see this ${cfg.thing}. Nothing was granted.` };
    return { ok: false, error: "Couldn't grant access. Nothing was granted." };
  }

  // §5 — one audit row per grant.
  const entityLabel = await recordLabel(supabase, cfg, recordId);
  for (const r of checked.rows) {
    const label = r.role ? `role:${r.role}` : `user:${r.user_id}`;
    await logActivity(cfg.entityType, recordId, "update", { [cfg.changesKey]: { from: null, to: `granted ${label}` } }, { entityLabel });
  }
  revalidate(cfg.path(recordId));
  return { ok: true, data: { granted: checked.rows.length } };
}

export async function revokeRecordAccess(
  cfg: RecordGrantConfig,
  recordId: string,
  assignmentId: string,
  revalidate: (path: string) => void
): Promise<Result<null>> {
  const gate = await requireAdmin();
  if (!gate.ok) return { ok: false, error: gate.error };
  const supabase = await createClient();
  const { data: prior } = await supabase
    .from(cfg.table)
    .select("id, user_id, role")
    .eq("id", assignmentId)
    .eq(cfg.fk, recordId)
    .maybeSingle();
  if (!prior) return { ok: false, error: "That access was already removed." };
  const { error } = await supabase.from(cfg.table).delete().eq("id", assignmentId);
  if (error) return { ok: false, error: "Couldn't remove access. Nothing was changed." };
  const p = prior as { role: string | null; user_id: string | null };
  const label = p.role ? `role:${p.role}` : `user:${p.user_id}`;
  await logActivity(cfg.entityType, recordId, "update", { [cfg.changesKey]: { from: `granted ${label}`, to: null } }, {
    entityLabel: await recordLabel(supabase, cfg, recordId),
  });
  revalidate(cfg.path(recordId));
  return { ok: true, data: null };
}

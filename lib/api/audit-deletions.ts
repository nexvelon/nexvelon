import "server-only";

// PERM-DB-2 addendum (Jay, 2026-12-06) — Admin deleting audit history chooses, per delete:
//   • "with_reason": the deletion is recorded (who, when, which table, a snapshot of every
//     row erased, a mandatory reason) in the append-only public.audit_deletions (0162), so
//     on inspection what Admin removed matches the record exactly;
//   • "no_trace": the rows are erased and nothing records it.
// Runs server-side through the service role, after the caller's requireAdmin. Signed-in
// users can't delete audit rows directly at all (0160).

import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth/profile";

export type AuditDeleteMode = { mode: "no_trace" } | { mode: "with_reason"; reason: string };
export type AuditTable = "quote_audit_log" | "settings_audit_log" | "stock_movements";

/** Validate what the browser sent. A record needs a real reason (≥ 3 characters). */
export function parseAuditDeleteMode(
  raw: unknown
): { ok: true; mode: AuditDeleteMode } | { ok: false; error: string } {
  const m = raw as { mode?: unknown; reason?: unknown } | null | undefined;
  if (m?.mode === "no_trace") return { ok: true, mode: { mode: "no_trace" } };
  if (m?.mode === "with_reason") {
    const reason = typeof m.reason === "string" ? m.reason.trim() : "";
    if (reason.length < 3) {
      return { ok: false, error: "A reason is required (at least 3 characters) to record this deletion." };
    }
    return { ok: true, mode: { mode: "with_reason", reason } };
  }
  return { ok: false, error: "Choose how to delete: with a recorded reason, or with no trace." };
}

/** The rows about to be erased (read with the service role, before the delete). */
export async function snapshotAuditRows(
  table: AuditTable,
  column: string,
  value: string
): Promise<Record<string, unknown>[]> {
  const { data, error } = await createAdminClient().from(table).select("*").eq(column, value);
  if (error) throw new Error(`snapshotAuditRows(${table}): ${error.message}`);
  return (data ?? []) as Record<string, unknown>[];
}

/** Record a "with reason" deletion. No-op for "no_trace" or when nothing was erased. */
export async function recordAuditDeletion(input: {
  mode: AuditDeleteMode;
  table: AuditTable;
  scope: string;
  rows: Record<string, unknown>[];
}): Promise<void> {
  if (input.mode.mode !== "with_reason" || input.rows.length === 0) return;
  const me = await getCurrentProfile();
  if (!me) throw new Error("You're not signed in.");
  const name =
    me.display_name?.trim() || [me.first_name, me.last_name].filter(Boolean).join(" ").trim() || me.email;
  const { error } = await createAdminClient().from("audit_deletions").insert({
    audit_table: input.table,
    scope: input.scope,
    row_count: input.rows.length,
    rows: input.rows,
    reason: input.mode.reason,
    actor_id: me.id,
    actor_name: name,
  });
  if (error) throw new Error(`recordAuditDeletion: ${error.message}`);
}

export interface AuditDeletion {
  id: string;
  audit_table: AuditTable;
  scope: string;
  row_count: number;
  rows: Record<string, unknown>[];
  reason: string;
  actor_name: string | null;
  created_at: string;
}

/** Admin's view of recorded deletions, newest first (RLS: Admin only). */
export async function listAuditDeletions(): Promise<AuditDeletion[]> {
  const { createClient } = await import("@/lib/supabase/server");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_deletions")
    .select("id, audit_table, scope, row_count, rows, reason, actor_name, created_at")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`listAuditDeletions: ${error.message}`);
  return (data ?? []) as AuditDeletion[];
}

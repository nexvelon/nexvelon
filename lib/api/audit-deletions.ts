import "server-only";

// AUDIT-DEL-2 (Jay, 2026-12-06) — revises PERM-DB-2's addendum: there is NO "no trace"
// delete. Admin's five audit-delete tools have ONE behaviour: every delete is itself
// written to the append-only public.audit_deletions (who, when, a snapshot of every row
// erased, a mandatory typed reason).
//
// The database enforces it (0163), not just this file: public.admin_delete_audit_rows is
// the only path that can delete quote_audit_log / settings_audit_log / stock_movements
// rows — it snapshots, records and deletes in one transaction — and a trigger on each of
// those tables refuses every other delete, service role included. audit_deletions itself
// refuses UPDATE / DELETE / TRUNCATE from everyone.

import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentProfile } from "@/lib/auth/profile";

export type AuditTable = "quote_audit_log" | "settings_audit_log" | "stock_movements";

/** Which rows an Admin delete may target, per table (mirrors the 0163 function). */
export type AuditDeleteTarget =
  | { table: "quote_audit_log"; column: "id" | "quote_id"; value: string }
  | { table: "settings_audit_log"; column: "id"; value: string }
  | { table: "stock_movements"; column: "id" | "product_id"; value: string };

/** Validate what the browser sent: a typed reason of at least 3 characters. Nothing else
 *  is accepted — there is no mode to choose. */
export function parseAuditDeleteReason(
  raw: unknown
): { ok: true; reason: string } | { ok: false; error: string } {
  const r = (raw as { reason?: unknown } | null | undefined)?.reason;
  const reason = typeof r === "string" ? r.trim() : "";
  if (reason.length < 3) {
    return { ok: false, error: "A reason is required (at least 3 characters). Nothing was deleted." };
  }
  return { ok: true, reason };
}

/** Delete audit rows and record the deletion, atomically, through the database's single
 *  recorded-delete path. Returns the number of rows erased (0 → nothing recorded). The
 *  caller enforces the Admin gate. */
export async function deleteAuditRowsWithRecord(
  target: AuditDeleteTarget,
  scope: string,
  reason: string
): Promise<number> {
  const me = await getCurrentProfile();
  if (!me) throw new Error("You're not signed in.");
  const name =
    me.display_name?.trim() || [me.first_name, me.last_name].filter(Boolean).join(" ").trim() || me.email;
  const { data, error } = await createAdminClient().rpc("admin_delete_audit_rows", {
    p_table: target.table,
    p_column: target.column,
    p_value: target.value,
    p_scope: scope,
    p_reason: reason,
    p_actor_id: me.id,
    p_actor_name: name,
  });
  if (error) throw new Error(`deleteAuditRowsWithRecord(${target.table}): ${error.message}`);
  return typeof data === "number" ? data : Number(data ?? 0);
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

"use server";
import { parseAuditDeleteMode, recordAuditDeletion, snapshotAuditRows } from "@/lib/api/audit-deletions";
import { requireAdmin } from "@/lib/permissions/resolve";

// POLISH-17 — server actions for the locked legal-document editor + audit log.
// Only the two T&C settings keys can be written through here. Every save and
// restore appends a row to settings_audit_log. Admin-gated (defense in depth on
// top of RLS). POLISH-30 — admins may now hard-delete an individual version
// (deleteAuditEntryAction); the log is no longer strictly append-only.

import { revalidatePath } from "next/cache";
import { getSetting, setSetting } from "@/lib/api/company-settings";
import { LEGAL_DOC_NAMES } from "@/lib/legal-doc-keys";
import {
  insertAuditRow,
  listAuditRows,
  getAuditRow,
  deleteAuditRow,
  type DbSettingsAuditRow,
  type AuditFilters,
} from "@/lib/api/settings-audit";
import { changeSummary } from "@/lib/word-diff";
import { businessDateTime } from "@/lib/format";
import type { DbProfile } from "@/lib/types/database";

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unknown error";
  return { ok: false, error: message };
}

function editorName(p: DbProfile): string {
  return (
    p.display_name?.trim() ||
    [p.first_name, p.last_name].filter(Boolean).join(" ").trim() ||
    p.email
  );
}

function assertLegalKey(key: string): void {
  if (!LEGAL_DOC_NAMES[key]) {
    throw new Error("This document is not an editable legal document.");
  }
}

/** Save an edit: append an audit row, then update the setting. */
export async function saveLegalDocumentAction(
  settingKey: string,
  newText: string
): Promise<ActionResult<{ auditId: string }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    assertLegalKey(settingKey);

    const current = (await getSetting(settingKey)) ?? "";
    if (current === newText) {
      return { ok: false, error: "No changes to save." };
    }

    const row = await insertAuditRow({
      setting_key: settingKey,
      before_text: current,
      after_text: newText,
      edited_by_user_id: gate.profile.id,
      edited_by_email: gate.profile.email,
      edited_by_name: editorName(gate.profile),
      action_type: "edit",
      change_summary: changeSummary(current, newText),
    });

    await setSetting(settingKey, newText);
    revalidatePath("/settings");
    revalidatePath("/quotes/new");
    return { ok: true, data: { auditId: row.id } };
  } catch (e) {
    return fail(e);
  }
}

/** List audit entries (admin-only), newest first, with optional filters. */
export async function getAuditLogAction(
  filters: AuditFilters = {}
): Promise<ActionResult<DbSettingsAuditRow[]>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    return { ok: true, data: await listAuditRows(filters) };
  } catch (e) {
    return fail(e);
  }
}

/** Restore a prior version: append a NEW audit row (action_type='restore')
 *  whose before = the current value, after = the target version, then write the
 *  restored value. The chain is preserved indefinitely. */
export async function restoreLegalDocumentAction(
  auditId: string
): Promise<ActionResult<{ newAuditId: string }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;

    const target = await getAuditRow(auditId);
    if (!target) return { ok: false, error: "That version no longer exists." };
    assertLegalKey(target.setting_key);

    const current = (await getSetting(target.setting_key)) ?? "";
    const restoredText = target.after_text;

    const fromWhen = businessDateTime(target.edited_at);
    const fromWho = target.edited_by_name ?? "an earlier editor";

    const row = await insertAuditRow({
      setting_key: target.setting_key,
      before_text: current,
      after_text: restoredText,
      edited_by_user_id: gate.profile.id,
      edited_by_email: gate.profile.email,
      edited_by_name: editorName(gate.profile),
      action_type: "restore",
      restored_from_audit_id: target.id,
      change_summary: `Restored from ${fromWhen} version by ${fromWho}`,
    });

    await setSetting(target.setting_key, restoredText);
    revalidatePath("/settings");
    revalidatePath("/quotes/new");
    return { ok: true, data: { newAuditId: row.id } };
  } catch (e) {
    return fail(e);
  }
}

/** POLISH-30 — Admin-only hard delete of a single audit-log version. Permanent;
 *  the deletion itself is intentionally NOT logged. Any entry that restored from
 *  this version keeps working (its restored_from_audit_id FK is ON DELETE SET
 *  NULL). This relaxes POLISH-17's append-only guarantee, by request. */
// PERM-DB-2 (Jay) — Admin chooses: record the deletion with a reason, or no trace.
export async function deleteAuditEntryAction(
  auditId: string,
  how?: unknown
): Promise<ActionResult<{ deleted: true }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const parsed = parseAuditDeleteMode(how);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const rows = parsed.mode.mode === "with_reason" ? await snapshotAuditRows("settings_audit_log", "id", auditId) : [];
    await deleteAuditRow(auditId);
    await recordAuditDeletion({ mode: parsed.mode, table: "settings_audit_log", scope: "one settings history entry", rows });
    revalidatePath("/settings");
    return { ok: true, data: { deleted: true } };
  } catch (e) {
    return fail(e);
  }
}

// PERM-DB-2 addendum — Admin's view of recorded audit deletions (who, when, what, why).
export async function listAuditDeletionsAction(): Promise<ActionResult<import("@/lib/api/audit-deletions").AuditDeletion[]>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const { listAuditDeletions } = await import("@/lib/api/audit-deletions");
    return { ok: true, data: await listAuditDeletions() };
  } catch (e) {
    return fail(e);
  }
}

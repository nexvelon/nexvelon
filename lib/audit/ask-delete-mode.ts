// PERM-DB-2 addendum (Jay, 2026-12-06) — when Admin deletes audit history, Admin picks how:
//   OK  → delete and keep a permanent record (who, when, what was erased, and a reason)
//   or  → delete with NO trace (nothing records that it was erased)
// Returns null if Admin backs out. Client-side helper; the server re-validates.

export type AuditDeleteChoice = { mode: "no_trace" } | { mode: "with_reason"; reason: string };

export function askAuditDeleteMode(what: string): AuditDeleteChoice | null {
  const keep = window.confirm(
    `${what}\n\nKeep a permanent record of this deletion?\n\n` +
      `OK — delete, and record who, when, exactly what was erased, and your reason.\n` +
      `Cancel — other options.`
  );
  if (keep) {
    const reason = window.prompt("Reason for deleting (required — kept with the record):");
    if (reason === null) return null;
    if (reason.trim().length < 3) {
      window.alert("A reason is required (at least 3 characters). Nothing was deleted.");
      return null;
    }
    return { mode: "with_reason", reason: reason.trim() };
  }
  const noTrace = window.confirm(
    `Delete with NO trace?\n\nNothing will record that this was erased.\n\n` +
      `OK — delete with no trace.\nCancel — don't delete.`
  );
  return noTrace ? { mode: "no_trace" } : null;
}

// AUDIT-DEL-2 (Jay, 2026-12-06) — Admin deleting audit history has ONE behaviour: the
// deletion is recorded (who, when, exactly what was erased) with a mandatory typed
// reason. There is no "no trace" option. Returns null if Admin backs out or gives no
// reason. Client-side helper; the server and the database re-check the reason.

export type AuditDeleteReason = { reason: string };

export function askAuditDeleteReason(what: string): AuditDeleteReason | null {
  const reason = window.prompt(
    `${what}\n\nThis deletion is permanently recorded: who deleted it, when, and exactly ` +
      `what was erased.\n\nReason for deleting (required):`
  );
  if (reason === null) return null;
  if (reason.trim().length < 3) {
    window.alert("A reason is required (at least 3 characters). Nothing was deleted.");
    return null;
  }
  return { reason: reason.trim() };
}

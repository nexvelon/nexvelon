// SOLD-BY-1 — how a commissioning check's sign-off reads, on screen and on the
// certificate. The database stamps who set the result and when (0148); a check
// completed before that has no record, and says so — it is never given a name
// (§2.2, §2.8: a fabricated sign-off on a fire system is worse than an absent one).

export interface SignOffFields {
  result: string;
  completed_by?: string | null;
  completed_at?: string | null;
  /** The signer's display name, resolved by the caller. */
  completed_by_name?: string | null;
}

export const NOT_RECORDED = "Not recorded";

function day(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-CA", {
        timeZone: "America/Toronto",
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

/** null while pending (nothing is signed off yet). */
export function signOffText(it: SignOffFields): string | null {
  if (it.result === "pending") return null;
  if (!it.completed_at) return NOT_RECORDED;
  const who = it.completed_by ? it.completed_by_name || "A user who no longer exists" : "System";
  return `${who} · ${day(it.completed_at)}`;
}

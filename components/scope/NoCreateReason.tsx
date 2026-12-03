// SCOPE-1 — shown where an "Add client" / "Add site" button would be, for anyone
// without clients:create (only Admins have it). A missing button with no reason
// reads as a bug; this says why (§2.8).

export const NO_CREATE_REASON = "Only an Admin can add clients and sites.";

export function NoCreateReason({ className = "" }: { className?: string }) {
  return (
    <span className={`text-muted-foreground text-[11px] ${className}`} role="note">
      {NO_CREATE_REASON}
    </span>
  );
}

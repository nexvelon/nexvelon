// SCOPE-1 — shown where an "Add client" / "Add site" button would be, for anyone
// without the permission. A missing button with no reason reads as a bug; this
// says why (§2.8). SCOPE-3 — adding a client (clients:create) and adding a site
// (sites:create) are separate permissions, so each has its own reason.

export const NO_CREATE_CLIENT_REASON = "You don't have permission to add clients.";
export const NO_CREATE_SITE_REASON = "You don't have permission to add sites.";
export const NO_CREATE_HINT = "Ask an Admin to add it, or to give you this permission.";

export function NoCreateReason({
  what,
  className = "",
}: {
  what: "clients" | "sites";
  className?: string;
}) {
  return (
    <span className={`text-muted-foreground text-[11px] ${className}`} role="note">
      {what === "clients" ? NO_CREATE_CLIENT_REASON : NO_CREATE_SITE_REASON}
    </span>
  );
}

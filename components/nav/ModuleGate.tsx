// NAV-1 — every module's layout wraps its pages in this. Someone who reaches a
// module they can't use (a typed URL, an old link, a bookmark) gets a page that
// says so and names the module — not a 404, a blank page, a silent redirect, or
// the module's data. Uses the same rule and the same DB-resolved permissions as
// the sidebar, so the two can't disagree.

import Link from "next/link";
import { getCurrentAuth } from "@/lib/permissions/resolve";
import { canSeeModule, moduleFor } from "@/lib/nav/modules";

export async function ModuleGate({ href, children }: { href: string; children: React.ReactNode }) {
  const mod = moduleFor(href);
  const auth = await getCurrentAuth();
  const allowed =
    !!auth.profile &&
    canSeeModule(mod, { role: auth.profile.role, status: auth.profile.status }, (r) => auth.can(r, "view"));
  if (allowed) return <>{children}</>;
  return <NoAccess label={mod.label} />;
}

export function NoAccess({ label }: { label: string }) {
  return (
    <div className="mx-auto mt-16 max-w-md text-center" role="alert" data-testid="no-access">
      <h1 className="font-serif text-xl font-semibold" style={{ color: "var(--brand-primary)" }}>
        You don&apos;t have access to {label}.
      </h1>
      <p className="text-muted-foreground mt-2 text-sm">
        Ask your administrator if you need it. They can give your role access in Users &amp; Permissions.
      </p>
      <Link href="/dashboard" className="mt-4 inline-block text-sm underline">
        Go to the dashboard
      </Link>
    </div>
  );
}

// CL-9 — Server component entry for the full-screen client-creation page.
// (app)/layout.tsx already gates the route group on an authenticated session
// + a usable profile, so we don't re-check here. This file exists mainly to
// follow the /quotes/new precedent (RSC wrapper → "use client" view) and to
// give us a server boundary for any future server-fetched data the create
// form might need (e.g., account-manager picker pre-load).

import { NewClientPageClient } from "./NewClientPageClient";
import { can } from "@/lib/permissions/resolve";
import { NO_CREATE_REASON } from "@/components/scope/NoCreateReason";

export const dynamic = "force-dynamic";

export default async function NewClientPage() {
  // SCOPE-1 — only Admins create clients; say so instead of a form that would fail.
  if (!(await can("clients", "create"))) return <CreateDenied />;
  return <NewClientPageClient />;
}

function CreateDenied() {
  return (
    <div className="bg-card mx-auto mt-10 max-w-md rounded-md border border-[var(--border)] p-6 text-center text-sm">
      <p className="font-medium">{NO_CREATE_REASON}</p>
      <p className="text-muted-foreground mt-2 text-xs">
        Ask an Admin to add it and assign you its sites.
      </p>
    </div>
  );
}

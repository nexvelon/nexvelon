"use client";

// SCOPE-4 — "Who can see this client". Admin-only (the page renders it only for an
// Active Admin; the actions and the database re-check). Built on RecordAccessSection,
// the one per-record grant control (shared with service contracts, SOLD-BY-1), which
// matches the SCOPE-1B site picker.
//
// What's particular to a client: a person also sees it through any site under it they
// hold. So a row says when removing it won't take the client away, and people who see
// it only through its sites are listed underneath (§2.8). Who entered the client is
// shown as a record — it grants nothing.

import { useMemo } from "react";
import {
  grantClientAccessManyAction,
  listClientAccessAction,
  revokeClientAccessAction,
  type ClientAccessData,
} from "@/app/(app)/clients/[id]/access-actions";
import { RecordAccessSection, type RecordAccessConfig } from "@/components/scope/RecordAccessSection";
import { throughSites } from "@/lib/scope/client-access";

function formatDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
}

export function ClientAccessSection({ clientId }: { clientId: string }) {
  const config = useMemo<RecordAccessConfig>(
    () => ({
      noun: "client",
      headingId: "client-access-heading",
      heading: "Who can see this client",
      intro: (
        <>
          Admins see every client. Anyone else sees this client if it&apos;s granted to them or to their role here, or if
          they hold one of its sites. Creating a client grants it to its creator; you can remove that like any other.
        </>
      ),
      recordLine: (data) => {
        const createdBy = (data as ClientAccessData).createdBy;
        return (
          <p className="text-muted-foreground mt-1 text-xs" data-testid="client-created-by">
            {createdBy
              ? `Created by ${createdBy.label} on ${formatDate(createdBy.at)} — a record only; it doesn't give access.`
              : "Created by: not recorded."}
          </p>
        );
      },
      emptyText: (data) =>
        (data.throughSitesOnly ?? []).length === 0
          ? "Only Admins can see this client."
          : "No one is granted this client directly.",
      otherAccess: {
        label: "Sees this client through its sites",
        intro: "Also see this client through its sites (remove them from those sites to take it away):",
        item: (p) => (
          <>
            {p.label} <span className="text-muted-foreground">· {throughSites(p.sites)}</span>
          </>
        ),
      },
      list: () => listClientAccessAction(clientId),
      grantMany: (entries) => grantClientAccessManyAction({ clientId, entries }),
      revoke: (assignmentId) => revokeClientAccessAction({ clientId, assignmentId }),
    }),
    [clientId]
  );
  return <RecordAccessSection config={config} />;
}

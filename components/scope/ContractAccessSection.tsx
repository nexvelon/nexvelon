"use client";

// SOLD-BY-1 — "Who can see this contract". Admin-only. The same control as clients
// and sites (RecordAccessSection → the SCOPE-1B picker parts); only the wording and
// the actions differ. A contract is visible to Admins, the person who sold it, and
// anyone shared here — not to others holding its site, and not through any records
// level (company-wide included). SCOPE-5: people with "See all service contracts" also
// see it; they're listed under the grants.

import { useMemo } from "react";
import {
  grantContractAccessManyAction,
  listContractAccessAction,
  revokeContractAccessAction,
  type ContractAccessData,
} from "@/app/(app)/contracts/[id]/access-actions";
import { RecordAccessSection, type RecordAccessConfig } from "@/components/scope/RecordAccessSection";

export function ContractAccessSection({ contractId }: { contractId: string }) {
  const config = useMemo<RecordAccessConfig>(
    () => ({
      noun: "contract",
      headingId: "contract-access-heading",
      heading: "Who can see this contract",
      intro: (
        <>
          A service contract is private to the person who sold it. Admins see every contract; anyone else sees it only if
          it&apos;s shared with them or their role here, or they have &ldquo;See all service contracts&rdquo; in Users &amp;
          Permissions. Holding its site, or company-wide visibility, is not enough.
        </>
      ),
      recordLine: (data) => {
        const soldBy = (data as ContractAccessData).soldBy;
        return (
          <p className="text-muted-foreground mt-1 text-xs" data-testid="contract-sold-by">
            {soldBy
              ? `Sold by ${soldBy.label} — sees it as the seller. Only an Admin can change who sold it.`
              : "Sold by: not recorded — only Admins and people it's shared with can see it."}
          </p>
        );
      },
      emptyText: () => "Not shared with anyone.",
      otherAccess: {
        label: "Sees every contract",
        intro: "These people see every service contract (See all service contracts, set in Users & Permissions), so they don't need a share:",
        item: (p) => <span>{p.label}</span>,
      },
      list: () => listContractAccessAction(contractId),
      grantMany: (entries) => grantContractAccessManyAction({ contractId, entries }),
      revoke: (assignmentId) => revokeContractAccessAction({ contractId, assignmentId }),
    }),
    [contractId]
  );
  return <RecordAccessSection config={config} />;
}

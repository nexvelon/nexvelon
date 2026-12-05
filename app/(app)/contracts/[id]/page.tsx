// RECUR-1 — service contract detail. Gated clients:view; edit/generate need
// financials:edit (enforced in the actions + reflected in canManage).

import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth/profile";
import { hasPermission } from "@/lib/permissions";
import { adaptDbRole } from "@/lib/permissions/resolve";
import { getServiceContract } from "@/lib/api/service-contracts";
import { listLateFeesForContract, listCreditsForContract } from "@/lib/api/contract-adjustments";
import { getClients, listSites } from "@/lib/api/clients";
import { ContractDetail } from "@/components/modules/contracts/ContractDetail";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { ContractAccessSection } from "@/components/scope/ContractAccessSection";

export const dynamic = "force-dynamic";

export default async function ContractDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const me = await getCurrentProfile();
  const role = me ? adaptDbRole(me.role) : null;
  if (!role || !hasPermission(role, "clients", "view")) {
    return (
      <div className="mx-auto max-w-md py-16">
        <Card className="bg-card p-8 text-center shadow-sm">
          <h1 className="text-brand-navy font-serif text-2xl">Restricted</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            You don&rsquo;t have permission to view this contract.
          </p>
        </Card>
      </div>
    );
  }

  const detail = await getServiceContract(id);
  if (!detail) {
    return (
      <div className="bg-card mx-auto max-w-md rounded-lg border border-[var(--border)] p-8 text-center shadow-sm">
        <h1 className="text-brand-navy font-serif text-2xl">Contract not found</h1>
        {/* SOLD-BY-1 — a contract is visible only to Admins, the person who sold it, and
            anyone it's shared with, so "not found" also covers "not yours". */}
        <p className="text-muted-foreground mt-2 text-sm">
          It may not exist, or it belongs to someone else and hasn&rsquo;t been shared with you.
        </p>
        <Link href="/contracts" className="text-brand-gold mt-4 inline-block text-sm hover:underline">
          ← Back to Service Contracts
        </Link>
      </div>
    );
  }

  const canManage = hasPermission(role, "financials", "edit");
  // RECUR-2 — late fees are a financial view (financials:view); credits are part
  // of the contract's record (clients:view, like its invoices).
  const canViewFinancials = hasPermission(role, "financials", "view");
  const [clients, sites, lateFees, credits] = await Promise.all([
    getClients(),
    listSites(),
    canViewFinancials ? listLateFeesForContract(id) : Promise.resolve(null),
    listCreditsForContract(id),
  ]);
  const clientOptions = clients.map((c) => ({
    id: c.id,
    name: c.name,
    defaultOpco: (c as { default_opco: string | null }).default_opco ?? null,
  }));
  const siteOptions = sites.map((s) => ({ id: s.id, name: s.name, clientId: s.client_id }));

  // SOLD-BY-1 — the seller's name for the "Sold by" fact.
  let soldByLabel: string | null = null;
  if (detail.contract.sold_by) {
    const supabase = await createClient();
    const { data: p } = await supabase
      .from("profiles")
      .select("display_name, first_name, last_name, email")
      .eq("id", detail.contract.sold_by)
      .maybeSingle();
    soldByLabel = p
      ? p.display_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || p.email || "Unnamed user"
      : "A user who no longer exists";
  }

  return (
    <div className="space-y-5">
      <ContractDetail
        detail={detail}
        canManage={canManage}
        clientOptions={clientOptions}
        siteOptions={siteOptions}
        lateFees={lateFees}
        credits={credits}
        soldByLabel={soldByLabel}
      />
      {/* SOLD-BY-1 — Admin-only: who can see this contract. */}
      {me?.role === "Admin" && me.status === "Active" && <ContractAccessSection contractId={detail.contract.id} />}
    </div>
  );
}

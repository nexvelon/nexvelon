"use server";

// SOLD-BY-1 — "Who can see this contract": Admin-only sharing of one service contract
// with a person or a role. Same mechanism as clients (lib/scope/record-grants.ts) and
// the same picker (RecordAccessSection). Each change writes a §5 activity row on the
// contract (changes.contract_access { from, to }).
//
// A contract is visible ONLY to Admin, the person in "sold by", anyone shared with here,
// and (SCOPE-5) anyone holding "See all service contracts" (records:viewAllContracts,
// set in Users & Permissions) — not by holding its site, not by any records level,
// company-wide included. Those switch-holders are listed as "sees it another way", and a
// share removed from one of them doesn't take the contract away.
//
// The database refuses a non-Admin write to service_contract_assignments regardless.

import { revalidatePath } from "next/cache";
import { CONTRACTS_CELL } from "@/lib/scope/record-level";
import type { Entry } from "@/lib/scope/site-access-picker";
import {
  grantRecordAccess,
  listRecordGrants,
  personLabel,
  revokeRecordAccess,
  type RecordGrantConfig,
} from "@/lib/scope/record-grants";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const CONTRACT_GRANTS: RecordGrantConfig = {
  table: "service_contract_assignments",
  fk: "contract_id",
  recordTable: "service_contracts",
  labelColumn: "name",
  thing: "contract",
  entityType: "service_contract",
  changesKey: "contract_access",
  path: (id) => `/contracts/${id}`,
};

export interface ContractAccessData {
  rows: { id: string; userId: string | null; role: string | null; label: string; createdAt: string; siteNote: string | null }[];
  users: { id: string; label: string; role: string; roleLabel: string }[];
  roles: { value: string; label: string; count: number }[];
  /** Who sold it — the owner: always sees it, whatever is shared here. */
  soldBy: { id: string; label: string } | null;
  /** SCOPE-5 — people who see every contract through "See all service contracts". */
  throughSitesOnly: { id: string; label: string; sites: number }[];
}

export async function listContractAccessAction(contractId: string): Promise<Result<ContractAccessData>> {
  const base = await listRecordGrants(CONTRACT_GRANTS, contractId);
  if (!base.ok) return { ok: false, error: base.error };
  const { data: contract, error } = await base.supabase
    .from("service_contracts")
    .select("sold_by")
    .eq("id", contractId)
    .maybeSingle();
  if (error) return { ok: false, error: "Couldn't load who can see this contract." };
  const sellerId = (contract?.sold_by as string | null) ?? null;
  const seller = sellerId ? base.all.find((p) => p.id === sellerId) : null;

  // SCOPE-5 — who holds the switch: their role grants it and they aren't denied it, or
  // they're granted it themselves (deny > grant > role, as everywhere).
  const [{ data: roleRows, error: rErr }, { data: ovRows, error: oErr }] = await Promise.all([
    base.supabase.from("role_permission_matrix").select("role").eq("resource", "records").eq("action", CONTRACTS_CELL),
    base.supabase
      .from("user_permission_overrides")
      .select("user_id, state")
      .eq("resource", "records")
      .eq("action", CONTRACTS_CELL)
      .is("revoked_at", null),
  ]);
  if (rErr || oErr) return { ok: false, error: "Couldn't load who can see this contract." };
  const roleHas = new Set((roleRows ?? []).map((r) => r.role as string));
  const ov = new Map((ovRows ?? []).map((o) => [o.user_id as string, o.state as string]));
  const switchHolders = base.users
    .filter((u) => (ov.get(u.id) === "denied" ? false : ov.get(u.id) === "granted" || roleHas.has(u.role)))
    .map((u) => ({ id: u.id, label: u.label, sites: 0 }));
  const holderIds = new Set(switchHolders.map((h) => h.id));
  return {
    ok: true,
    data: {
      rows: base.rows.map((r) => ({
        ...r,
        siteNote:
          r.userId && r.userId === sellerId
            ? "also sees this contract as the seller"
            : r.userId && holderIds.has(r.userId)
              ? "also sees every contract (See all service contracts)"
              : null,
      })),
      users: base.users,
      roles: base.roles,
      soldBy: sellerId ? { id: sellerId, label: seller ? personLabel(seller) : "A user who no longer exists" } : null,
      throughSitesOnly: switchHolders,
    },
  };
}

export async function grantContractAccessManyAction(input: {
  contractId: string;
  entries: Entry[];
}): Promise<Result<{ granted: number }>> {
  return grantRecordAccess(CONTRACT_GRANTS, input.contractId, input.entries, revalidatePath);
}

export async function revokeContractAccessAction(input: {
  contractId: string;
  assignmentId: string;
}): Promise<Result<null>> {
  return revokeRecordAccess(CONTRACT_GRANTS, input.contractId, input.assignmentId, revalidatePath);
}

"use server";

// SOLD-BY-1 — "Who can see this contract": Admin-only sharing of one service contract
// with a person or a role. Same mechanism as clients (lib/scope/record-grants.ts) and
// the same picker (RecordAccessSection). Each change writes a §5 activity row on the
// contract (changes.contract_access { from, to }).
//
// A contract is visible ONLY to Admin, the person in "sold by", and anyone shared with
// here — not by holding its site, not by records·viewAll. So unlike a client, there is
// no "also sees it another way" note: removing a share always takes it away (unless the
// person is the seller, which the panel shows at the top).
//
// The database refuses a non-Admin write to service_contract_assignments regardless.

import { revalidatePath } from "next/cache";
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
  return {
    ok: true,
    data: {
      rows: base.rows.map((r) => ({
        ...r,
        siteNote: r.userId && r.userId === sellerId ? "also sees this contract as the seller" : null,
      })),
      users: base.users,
      roles: base.roles,
      soldBy: sellerId ? { id: sellerId, label: seller ? personLabel(seller) : "A user who no longer exists" } : null,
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

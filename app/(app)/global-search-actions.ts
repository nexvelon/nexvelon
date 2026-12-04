"use server";

import { requireModule } from "@/lib/permissions/module-access";
import { getClients } from "@/lib/api/clients";
import type { DbClientWithCounts } from "@/lib/types/database";

export type SearchResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export async function searchClientsAction(
  query: string
): Promise<SearchResult<DbClientWithCounts[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const trimmed = query.trim();
    if (!trimmed) return { ok: true, data: [] };
    const clients = await getClients({ search: trimmed });
    // Cap to 8 results for the dropdown
    return { ok: true, data: clients.slice(0, 8) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

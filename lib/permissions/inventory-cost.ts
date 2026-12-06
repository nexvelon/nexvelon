import "server-only";

// PERM-GRANULAR-1 Step 2.2 — inventory cost: viewing and changing are separate
// switches (Jay: "viewing and editing are ALWAYS separate switches").
//
//   inventory:viewCost — may SEE product default cost, lot unit cost, PO line cost.
//   inventory:editCost — may SET / CHANGE them (needs viewCost too — no blind edits).
//
// Before, changing a cost came with inventory:edit / create (and inventory:delete for
// manual stock). Every role that could change cost then (Admin, ProjectManager,
// Warehouse) holds editCost now (migration 0155), so nobody gains or loses anything.
//
// The rule for a caller WITHOUT editCost is "restore on save": the cost they send is
// ignored and the stored / default cost is kept. Their other edits still go through, so
// a redacted form (cost = null) can no longer blank a real cost.

import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions/resolve";

export interface InventoryCostGates {
  canSeeCost: boolean;
  canEditCost: boolean;
}

/** Both switches, resolved once (deny > grant > role; Admin always). Fails closed. */
export async function inventoryCostGates(): Promise<InventoryCostGates> {
  try {
    const [view, edit] = await Promise.all([can("inventory", "viewCost"), can("inventory", "editCost")]);
    return { canSeeCost: view, canEditCost: view && edit };
  } catch {
    return { canSeeCost: false, canEditCost: false };
  }
}

/** Products' stored default cost, read server-side (a cost the caller didn't send). */
export async function productDefaultCosts(productIds: (string | null | undefined)[]): Promise<Map<string, number | null>> {
  const ids = [...new Set(productIds.filter((x): x is string => !!x))];
  const out = new Map<string, number | null>();
  if (ids.length === 0) return out;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("inventory_products")
    .select("id, default_unit_cost")
    .in("id", ids);
  if (error) throw new Error(`productDefaultCosts: ${error.message}`);
  for (const r of (data ?? []) as { id: string; default_unit_cost: number | null }[]) {
    out.set(r.id, r.default_unit_cost == null ? null : Number(r.default_unit_cost));
  }
  return out;
}

/** A product's default cost, or 0 when it has none (a received lot needs a number). */
export async function defaultCostOrZero(productId: string): Promise<number> {
  return (await productDefaultCosts([productId])).get(productId) ?? 0;
}

type CostLine = { product_id?: string | null; description?: string | null; unit_cost?: number };

/**
 * PO lines from a caller without editCost: every line keeps the cost already stored for
 * it (matched in order by product + description), and a new line takes the product's
 * default cost (0 for a free-text line).
 */
export async function restorePoLineCosts<L extends CostLine>(lines: L[], existing: CostLine[] = []): Promise<L[]> {
  const defaults = await productDefaultCosts(lines.map((l) => l.product_id));
  const pool = existing.map((e) => ({ ...e, used: false }));
  return lines.map((l) => {
    const match = pool.find(
      (e) => !e.used && (e.product_id ?? null) === (l.product_id ?? null) && (e.description ?? null) === (l.description ?? null)
    );
    if (match) {
      match.used = true;
      return { ...l, unit_cost: Number(match.unit_cost ?? 0) };
    }
    return { ...l, unit_cost: (l.product_id ? defaults.get(l.product_id) : null) ?? 0 };
  });
}

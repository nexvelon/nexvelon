import "server-only";

// PERM-GRANULAR-1 (1d) — project cost, gated in the database (migration 0152).
//
//   projects:viewCost — may SEE project cost (line unit cost, labour rate / amount,
//                       tech cost rates, margin snapshots, the cost side of rollup /
//                       WIP / performance). Admin, Accountant, ProjectManager.
//   projects:editCost — may CHANGE it. Admin, Accountant. Needs viewCost as well.
//
// The cost columns are not granted to signed-in users at all, so `select("*")` on
// job_line_items / labour_entries / techs fails. Read the *_COLUMNS lists below, then
// merge the costs with the with*Costs helpers: they call the gated database functions,
// which return nothing to a caller without viewCost — the merged value is then null,
// never 0 (§2.8). The database, not this file, is the boundary; this file only keeps
// the app's reads in step with it.

import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions/resolve";

type Db = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export interface ProjectCostGates {
  canSeeCost: boolean;
  canEditCost: boolean;
}

/** Resolve both switches once (deny > grant > role; Admin always). Fails closed. */
export async function projectCostGates(): Promise<ProjectCostGates> {
  try {
    const [view, edit] = await Promise.all([can("projects", "viewCost"), can("projects", "editCost")]);
    return { canSeeCost: view, canEditCost: view && edit };
  } catch {
    return { canSeeCost: false, canEditCost: false };
  }
}

/** Every job_line_items column except unit_cost / quoted_unit_cost. */
export const LINE_ITEM_COLUMNS =
  "id, job_id, cost_center_id, line_kind, item_code, description, category, quantity, unit_price, discount_pct, taxable, quoted_quantity, quoted_unit_price, quoted_discount_pct, sort_order, created_by, updated_by, created_at, updated_at, cost_code_id";

/** Every labour_entries column except cost_rate / amount. */
export const LABOUR_COLUMNS =
  "id, cost_center_id, tech_id, tech_name, worked_on, hours, note, created_by, updated_by, created_at, updated_at";

/** Every techs column except default_cost_rate. */
export const TECH_COLUMNS = "id, name, is_active, profile_id, created_at, updated_at";

async function rpcMap<T extends { id: string }>(
  supabase: Db,
  fn: "nx_line_item_costs" | "nx_labour_costs" | "nx_tech_cost_rates",
  ids: string[]
): Promise<Map<string, T>> {
  const map = new Map<string, T>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return map;
  const { data, error } = await supabase.rpc(fn, { p_ids: unique });
  if (error) {
    // Fail closed: no cost rather than a wrong one.
    console.warn(`[project-cost] ${fn} failed:`, error.message);
    return map;
  }
  for (const r of (data ?? []) as T[]) map.set(r.id, r);
  return map;
}

function n(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/** Adds unit_cost / quoted_unit_cost — the real value, or null when not allowed. */
export async function withLineItemCosts<R extends { id: string }>(
  rows: R[],
  supabase?: Db
): Promise<(R & { unit_cost: number | null; quoted_unit_cost: number | null })[]> {
  const sb = supabase ?? (await createSupabaseServerClient());
  const costs = await rpcMap<{ id: string; unit_cost: unknown; quoted_unit_cost: unknown }>(
    sb, "nx_line_item_costs", rows.map((r) => r.id)
  );
  return rows.map((r) => {
    const c = costs.get(r.id);
    return { ...r, unit_cost: c ? n(c.unit_cost) : null, quoted_unit_cost: c ? n(c.quoted_unit_cost) : null };
  });
}

/** Adds cost_rate / amount — the real value, or null when not allowed. */
export async function withLabourCosts<R extends { id: string }>(
  rows: R[],
  supabase?: Db
): Promise<(R & { cost_rate: number | null; amount: number | null })[]> {
  const sb = supabase ?? (await createSupabaseServerClient());
  const costs = await rpcMap<{ id: string; cost_rate: unknown; amount: unknown }>(
    sb, "nx_labour_costs", rows.map((r) => r.id)
  );
  return rows.map((r) => {
    const c = costs.get(r.id);
    return { ...r, cost_rate: c ? n(c.cost_rate) : null, amount: c ? n(c.amount) : null };
  });
}

/** Adds default_cost_rate — the real value, or null when not allowed (or not set). */
export async function withTechRates<R extends { id: string }>(
  rows: R[],
  supabase?: Db
): Promise<(R & { default_cost_rate: number | null })[]> {
  const sb = supabase ?? (await createSupabaseServerClient());
  const rates = await rpcMap<{ id: string; default_cost_rate: unknown }>(
    sb, "nx_tech_cost_rates", rows.map((r) => r.id)
  );
  return rows.map((r) => {
    const c = rates.get(r.id);
    return { ...r, default_cost_rate: c ? n(c.default_cost_rate) : null };
  });
}

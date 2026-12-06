import "server-only";

// PERM-GRANULAR-1 Step 3 addendum (Jay, 2026-12-06) — every manual stock add, manual
// removal and receipt reversal records WHO, WHEN and a MANDATORY REASON. These are the
// actions that can make stock disappear without anything looking wrong; the reason is
// what makes it visible later. public.stock_adjustments (migration 0159) is append-only:
// signed-in users can insert a row naming themselves and nothing else.

import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/profile";

export type StockAdjustmentKind = "manual_add" | "manual_remove" | "receipt_reversal";

export const STOCK_ADJUSTMENT_LABEL: Record<StockAdjustmentKind, string> = {
  manual_add: "Stock added manually",
  manual_remove: "Stock removed manually",
  receipt_reversal: "Received PO reversed",
};

export interface StockAdjustment {
  id: string;
  kind: StockAdjustmentKind;
  product_id: string | null;
  product_label: string | null;
  quantity: number;
  stock_ids: string[];
  po_number: string | null;
  reason: string;
  actor_id: string;
  actor_name: string | null;
  created_at: string;
}

/** The reason, trimmed — or an error message when it is missing / too short. */
export function checkReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (reason.length < 3) {
    return { ok: false, error: "A reason is required (at least 3 characters) — it is kept on the part's history." };
  }
  return { ok: true, reason };
}

export async function recordStockAdjustment(input: {
  kind: StockAdjustmentKind;
  productId: string;
  productLabel: string | null;
  quantity: number;
  stockIds?: string[];
  poNumber?: string | null;
  reason: string;
}): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const me = await getCurrentProfile();
  if (!me) throw new Error("You're not signed in.");
  const name =
    me.display_name?.trim() ||
    [me.first_name, me.last_name].filter(Boolean).join(" ").trim() ||
    me.email;
  const { error } = await supabase.from("stock_adjustments").insert({
    kind: input.kind,
    product_id: input.productId,
    product_label: input.productLabel,
    quantity: input.quantity,
    stock_ids: input.stockIds ?? [],
    po_number: input.poNumber ?? null,
    reason: input.reason,
    actor_id: me.id,
    actor_name: name,
  });
  if (error) throw new Error(`recordStockAdjustment: ${error.message}`);
}

const COLUMNS =
  "id, kind, product_id, product_label, quantity, stock_ids, po_number, reason, actor_id, actor_name, created_at";

/** One part's adjustments, newest first (its history). */
export async function listStockAdjustmentsForProduct(productId: string): Promise<StockAdjustment[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("stock_adjustments")
    .select(COLUMNS)
    .eq("product_id", productId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`listStockAdjustmentsForProduct: ${error.message}`);
  return (data ?? []) as StockAdjustment[];
}

/** Every adjustment in a date range, newest first (the inventory report). */
export async function listStockAdjustments(range: { from?: string | null; to?: string | null } = {}): Promise<StockAdjustment[]> {
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("stock_adjustments").select(COLUMNS).order("created_at", { ascending: false });
  if (range.from) q = q.gte("created_at", range.from);
  if (range.to) q = q.lte("created_at", `${range.to}T23:59:59.999Z`);
  const { data, error } = await q.limit(5000);
  if (error) throw new Error(`listStockAdjustments: ${error.message}`);
  return (data ?? []) as StockAdjustment[];
}

import "server-only";

// ============================================================================
// Server-only inventory products API — INV-2a (Path A adapter).
//
// The inventory schema (migration 0021) is two-table specific-identification:
//   - inventory_products : catalog (sku / name / category / reference cost …)
//   - inventory_stock    : one row per physical unit / bulk lot, each carrying
//                          its own unit_cost (§2.4 specific-identification)
//
// The existing inventory UI (StockTab, stat cards, lib/inventory-data helpers)
// is built on the legacy aggregate `Product` shape. This module is the seam
// between the two: it reads both tables and ROLLS UP in-stock units into the
// `Product` contract so the UI lights up on real data with zero UI-type churn.
//
// IMPORTANT (§2.4): `avgCost` here is a DISPLAY-ONLY rollup of in-stock units.
// It is NOT a margin-costing input — margin uses the per-unit cost on the
// actual consumed inventory_stock row (lands in INV-4). The catalog
// `default_unit_cost` maps to Product.cost as a REFERENCE price, not an
// average.
//
// Auth posture mirrors lib/api/clients.ts: backed by the cookie-aware server
// client, so RLS on the inventory tables is enforced for the caller's session.
// ============================================================================

import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  DbInventoryProduct,
  DbInventoryProductInsert,
  DbInventoryProductUpdate,
  DbInventoryStock,
  DbInventoryStockInsert,
  DbInventoryStockUpdate,
} from "@/lib/types/database";
import type {
  Product,
  ProductCategory,
  ProductManufacturer,
  Vendor,
} from "@/lib/types";

import { productImagePublicUrl } from "@/lib/product-image-url";
import { getDefaultWarehouse } from "@/lib/api/stock-locations";
import {
  recordConsumptionMovement,
  recordOriginMovement,
} from "@/lib/api/stock-movements";
import { resolveCategoryPaths } from "@/lib/api/categories";
import { isSerializedProduct } from "@/lib/inventory-serial";

async function db() {
  return createSupabaseServerClient();
}

// Thin slice of inventory_stock needed for the aggregate rollup.
type StockSlice = Pick<
  DbInventoryStock,
  "product_id" | "quantity" | "unit_cost" | "location" | "acquired_at"
>;

/**
 * Map one catalog row + its in-stock units into the legacy aggregate Product
 * (Path A). `stock` / `avgCost` / `byLocation` / `lastReceived` are COMPUTED
 * from the stock rows — never stored. supabase-js returns numeric columns as
 * strings, so every numeric is coerced via Number().
 */
function toProduct(
  p: DbInventoryProduct,
  inStock: StockSlice[],
  // PART-FORM-2: id → tier markup %, to resolve a part's quote-default margin.
  tierMargins?: Map<string, number>,
  // PART-FIX-2: category_id → root→leaf name path, for the tree-aware filter.
  categoryPaths?: Map<string, string[]>
): Product {
  const stock = inStock.reduce((n, r) => n + Number(r.quantity), 0);
  const totalCost = inStock.reduce(
    (n, r) => n + Number(r.unit_cost) * Number(r.quantity),
    0
  );
  // Display-only weighted rollup of the units currently on hand (§2.4).
  const avgCost = stock > 0 ? totalCost / stock : undefined;

  // Group units by location into the Product.byLocation shape. DB location is
  // free-text and locations are operator-managed, so this is keyed by the raw
  // location string — every location (incl. 'Default' / operator-added) is kept
  // so it can render in the breakdown + filter (B-3).
  const byLocation: Record<string, number> = {};
  for (const r of inStock) {
    if (!r.location) continue;
    byLocation[r.location] = (byLocation[r.location] ?? 0) + Number(r.quantity);
  }

  // Latest acquisition date among the in-stock units (ISO dates sort lexically).
  let lastReceived: string | undefined;
  for (const r of inStock) {
    if (r.acquired_at && (!lastReceived || r.acquired_at > lastReceived)) {
      lastReceived = r.acquired_at;
    }
  }

  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    // DB columns are free-text; the unions are the dropdown vocabulary. The
    // DB is source of truth — cast rather than redefining the UI unions.
    manufacturer: (p.manufacturer ?? "") as ProductManufacturer,
    category: (p.category ?? "") as ProductCategory,
    subcategory: p.subcategory ?? undefined,
    vendor: (p.vendor ?? "") as Vendor,
    cost: p.default_unit_cost != null ? Number(p.default_unit_cost) : 0,
    price: p.list_price != null ? Number(p.list_price) : 0,
    // PART-FORM-2: MSRP (reference) + resolved quote-default margin (tier mode).
    msrp: p.msrp != null ? Number(p.msrp) : undefined,
    marginTierId: p.margin_tier_id ?? undefined,
    quoteDefaultMargin:
      p.margin_tier_id != null ? tierMargins?.get(p.margin_tier_id) : undefined,
    // PART-FIX-2: hierarchical category leaf + resolved path (legacy strings
    // above are untouched).
    categoryId: p.category_id ?? undefined,
    categoryPath:
      p.category_id != null ? categoryPaths?.get(p.category_id) : undefined,
    stock,
    reorderPoint: p.reorder_point ?? 0,
    reorderQty: p.reorder_qty ?? undefined,
    avgCost, // display-only
    byLocation: Object.keys(byLocation).length > 0 ? byLocation : undefined,
    lastReceived,
    searchAliases: p.search_aliases ?? [],
    notifyAddons: p.notify_addons ?? false,
    addons: p.addons ?? [],
    upc: p.upc ?? undefined,
    masterPartNumber: p.master_part_number ?? undefined,
    imageUrl: productImagePublicUrl(p.image_path),
  };
}

/**
 * Group a flat list of stock slices by product_id for the rollup join.
 */
function groupStockByProduct(rows: StockSlice[]): Map<string, StockSlice[]> {
  const map = new Map<string, StockSlice[]>();
  for (const r of rows) {
    const list = map.get(r.product_id);
    if (list) list.push(r);
    else map.set(r.product_id, [r]);
  }
  return map;
}

/**
 * List every catalog product, each rolled up with its in-stock units into the
 * aggregate Product shape. Two round-trips (catalog + in-stock rows) joined in
 * JS — same no-N+1 posture as getClients.
 */
export async function listProducts(): Promise<Product[]> {
  const supabase = await db();

  const { data: catalog, error: catErr } = await supabase
    .from("inventory_products")
    .select("*")
    .order("name", { ascending: true });
  if (catErr) throw new Error(`listProducts: ${catErr.message}`);
  if (!catalog || catalog.length === 0) return [];

  const { data: stock, error: stockErr } = await supabase
    .from("inventory_stock")
    .select("product_id, quantity, unit_cost, location, acquired_at")
    .eq("status", "in_stock");
  if (stockErr) throw new Error(`listProducts/stock: ${stockErr.message}`);

  // PART-FORM-2: tier markups (tier_1 per row) to resolve quote-default margins.
  const tierMargins = await loadTierMargins(supabase);

  // PART-FIX-2: resolve category paths for the parts that have a category_id.
  const catIds = (catalog as DbInventoryProduct[])
    .map((p) => p.category_id)
    .filter((v): v is string => !!v);
  const categoryPaths = await resolveCategoryPaths(catIds);

  const byProduct = groupStockByProduct((stock ?? []) as StockSlice[]);

  return (catalog as DbInventoryProduct[]).map((p) =>
    toProduct(p, byProduct.get(p.id) ?? [], tierMargins, categoryPaths)
  );
}

// PART-FORM-2: map of margin_tier_id → its primary markup (tier_1). Used to
// resolve a part's quote-default margin without an N+1 query.
async function loadTierMargins(
  supabase: Awaited<ReturnType<typeof db>>
): Promise<Map<string, number>> {
  const { data } = await supabase.from("margin_tiers").select("id, tier_1");
  const map = new Map<string, number>();
  for (const t of (data ?? []) as { id: string; tier_1: number }[]) {
    map.set(t.id, Number(t.tier_1));
  }
  return map;
}

/**
 * Fetch a single product by catalog id, rolled up with its in-stock units.
 * Returns null when the id doesn't match a catalog row.
 */
export async function getProductById(id: string): Promise<Product | null> {
  const supabase = await db();

  const { data: product, error: prodErr } = await supabase
    .from("inventory_products")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (prodErr) throw new Error(`getProductById: ${prodErr.message}`);
  if (!product) return null;

  const { data: stock, error: stockErr } = await supabase
    .from("inventory_stock")
    .select("product_id, quantity, unit_cost, location, acquired_at")
    .eq("product_id", id)
    .eq("status", "in_stock");
  if (stockErr) throw new Error(`getProductById/stock: ${stockErr.message}`);

  const row = product as DbInventoryProduct;
  const categoryPaths = row.category_id
    ? await resolveCategoryPaths([row.category_id])
    : undefined;
  return toProduct(
    row,
    (stock ?? []) as StockSlice[],
    undefined,
    categoryPaths
  );
}

/**
 * Fetch the RAW catalog row (DbInventoryProduct) by id — the lossless source
 * for the detail page's display + edit form. getProductById() rolls up into
 * the aggregate Product (no tracking_mode / description / unit_of_measure / raw
 * cost columns), so the edit form needs this raw shape instead. Returns null
 * when the id doesn't match.
 */
export async function getProductRowById(
  id: string
): Promise<DbInventoryProduct | null> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("inventory_products")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getProductRowById: ${error.message}`);
  return (data as DbInventoryProduct | null) ?? null;
}

// ----------------------------------------------------------------------------
// Catalog writes (INV-2b). These touch inventory_products only — stock units
// (inventory_stock) are managed separately (receiving lands in INV-2d).
// ----------------------------------------------------------------------------

/**
 * Create a catalog product. A freshly-created product has no stock units yet,
 * so it rolls up via toProduct(row, []) → stock 0, no avgCost/byLocation.
 */
export async function createProduct(
  input: DbInventoryProductInsert
): Promise<Product> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("inventory_products")
    .insert(input)
    .select("*")
    .single();
  if (error) throw new Error(`createProduct: ${error.message}`);
  return toProduct(data as DbInventoryProduct, []);
}

/**
 * Update a catalog product. Stamps updated_at (the DB default only fires on
 * insert). Returns the re-rolled Product (with its current stock units).
 */
export async function updateProduct(
  id: string,
  patch: DbInventoryProductUpdate
): Promise<Product> {
  const supabase = await db();
  const { error } = await supabase
    .from("inventory_products")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`updateProduct: ${error.message}`);

  const updated = await getProductById(id);
  if (!updated) throw new Error("updateProduct: product not found after update");
  return updated;
}

/**
 * Hard-delete a catalog product. inventory_stock.product_id is ON DELETE
 * RESTRICT (0021), so a product with stock units cannot be deleted — Postgres
 * raises a foreign-key violation (SQLSTATE 23503). We surface a friendly
 * operator-facing message instead of the raw constraint error.
 */
export async function deleteProduct(id: string): Promise<void> {
  const supabase = await db();
  const { error } = await supabase
    .from("inventory_products")
    .delete()
    .eq("id", id);
  if (error) {
    if (error.code === "23503") {
      // PARTS-1: the FK RESTRICT can fire from inventory_stock OR
      // purchase_order_lines — name both so the message is accurate.
      throw new Error(
        "Cannot delete this part — it's still referenced by stock units, " +
          "purchase-order lines or its stock movement history. Stock history " +
          "is kept permanently, so a part that has moved stock can't be deleted."
      );
    }
    throw new Error(`deleteProduct: ${error.message}`);
  }
}

/**
 * List every stock unit (all statuses) for a product, newest acquisition
 * first — backs the read-only units table on the detail page.
 */
export async function listStockForProduct(
  productId: string
): Promise<DbInventoryStock[]> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("inventory_stock")
    .select("*")
    .eq("product_id", productId)
    .order("acquired_at", { ascending: false });
  if (error) throw new Error(`listStockForProduct: ${error.message}`);
  return (data ?? []) as DbInventoryStock[];
}

/**
 * Bulk-insert catalog products (INV-2c). INSERT-only — no upsert/update-by-sku.
 * Rows whose sku already exists in the table, OR is duplicated earlier within
 * the same batch, are dropped and reported in `skipped` (the sku string). The
 * sku UNIQUE constraint (0021) is the backstop; the pre-check makes skips
 * explicit and keeps the insert from aborting the whole batch on a collision.
 */
export async function bulkCreateProducts(
  inputs: DbInventoryProductInsert[]
): Promise<{ created: number; createdIds: string[]; skipped: string[] }> {
  if (inputs.length === 0) return { created: 0, createdIds: [], skipped: [] };
  const supabase = await db();

  // 1) existing SKUs already in the catalog.
  const { data: existingRows, error: existErr } = await supabase
    .from("inventory_products")
    .select("sku");
  if (existErr) throw new Error(`bulkCreateProducts: ${existErr.message}`);
  const existing = new Set(
    (existingRows ?? []).map((r) => (r.sku as string).toLowerCase())
  );

  // 2) filter out existing + intra-batch duplicate SKUs.
  const seen = new Set<string>();
  const skipped: string[] = [];
  const toInsert: DbInventoryProductInsert[] = [];
  for (const row of inputs) {
    const key = row.sku.toLowerCase();
    if (existing.has(key) || seen.has(key)) {
      skipped.push(row.sku);
      continue;
    }
    seen.add(key);
    toInsert.push(row);
  }

  if (toInsert.length === 0) return { created: 0, createdIds: [], skipped };

  // 3) insert the remainder.
  const { data: inserted, error: insErr } = await supabase
    .from("inventory_products")
    .insert(toInsert)
    .select("id");
  if (insErr) throw new Error(`bulkCreateProducts/insert: ${insErr.message}`);

  const createdIds = (inserted ?? []).map((r) => r.id as string);
  return { created: createdIds.length, createdIds, skipped };
}

// ----------------------------------------------------------------------------
// Stock units (INV-2d). Receiving creates inventory_stock rows; unit lifecycle
// flips status / deletes. The 'allocated' status is owned by site allocation
// (INV-3) — it is never set here.
// ----------------------------------------------------------------------------

export type ReceiveStockInput = {
  quantity: number;
  unit_cost: number;
  location?: string | null;
  supplier?: string | null;
  poNumber?: string; // C-2a: optional PO #, stamped on every row of the receipt
  acquired_at?: string | null; // defaults to today (UTC date)
  serials?: string[]; // serialized only; mapped 1:1 to the first N units
};

// PART-FIX-1 — when a non-"Each" part tracks individual units, one received
// pack expands into pack_size individual rows. Returns the expanded total, or
// null when pack-expansion doesn't apply (keep today's per-pack behaviour).
function packExpansion(
  product: DbInventoryProduct,
  qty: number
): number | null {
  if (
    product.track_individual_units &&
    product.unit_of_measure.toLowerCase() !== "each" &&
    product.pack_size != null &&
    Number(product.pack_size) > 0
  ) {
    return qty * Number(product.pack_size);
  }
  return null;
}

/**
 * Receive stock against a product. The product's tracking_mode decides the
 * shape:
 *   - SERIALIZED → `quantity` rows, each quantity:1, serial_number from
 *     serials[i] (or null past the end of the list).
 *   - BULK / NON_SERIALIZED → ONE row with quantity:N, serial_number null (each
 *     receipt is its own row, so distinct costs stay separate per §2.4).
 * All received rows enter as status 'in_stock' and carry the receipt's PO #
 * (if any). acquired_at defaults to today.
 */
export async function receiveStock(
  productId: string,
  input: ReceiveStockInput
): Promise<{ created: number }> {
  if (!Number.isFinite(input.quantity) || input.quantity < 1) {
    throw new Error("receiveStock: quantity must be a positive integer.");
  }
  if (!Number.isFinite(input.unit_cost) || input.unit_cost < 0) {
    throw new Error("receiveStock: unit cost must be zero or greater.");
  }

  const product = await getProductRowById(productId);
  if (!product) throw new Error("receiveStock: product not found.");

  const supabase = await db();
  const acquired = input.acquired_at ?? new Date().toISOString().slice(0, 10);
  // MOVE-1 (CHANGE 5): received stock lands in the default Main Warehouse so the
  // part's movement history starts from origin.
  const warehouse = await getDefaultWarehouse();
  const poNum = input.poNumber?.trim() || null;
  const base = {
    product_id: productId,
    unit_cost: input.unit_cost,
    location: input.location ?? null,
    supplier: input.supplier ?? null,
    po_number: poNum,
    status: "in_stock" as const,
    acquired_at: acquired,
    current_location_id: warehouse?.id ?? null,
    // FIX-BATCH-O: one batch id shared by every row of this receipt.
    receive_batch_id: crypto.randomUUID(),
  };

  const serialized = isSerializedProduct(product);
  const expanded = packExpansion(product, input.quantity);
  const serials = input.serials ?? [];

  let toInsert: DbInventoryStockInsert[];
  if (expanded != null) {
    // PART-FIX-1: track-individual pack → one row per individual unit (qty 1).
    // Serialized parts get one serial each (mapped 1:1 to the first N units).
    toInsert = Array.from({ length: expanded }, (_, i) => ({
      ...base,
      serial_number: serialized ? serials[i]?.trim() || null : null,
      quantity: 1,
    }));
  } else if (!serialized) {
    toInsert = [{ ...base, serial_number: null, quantity: input.quantity }];
  } else {
    toInsert = Array.from({ length: input.quantity }, (_, i) => ({
      ...base,
      serial_number: serials[i]?.trim() || null,
      quantity: 1,
    }));
  }

  const { data, error } = await supabase
    .from("inventory_stock")
    .insert(toInsert)
    .select("id, quantity");
  if (error) throw new Error(`receiveStock: ${error.message}`);
  const created = (data ?? []) as { id: string; quantity: number }[];

  // Append an origin movement (vendor/PO → warehouse) per created row.
  if (warehouse) {
    const fromLabel = poNum
      ? `Received · PO ${poNum}`
      : input.supplier?.trim()
        ? `Received · ${input.supplier.trim()}`
        : "Received";
    for (const row of created) {
      await recordOriginMovement({
        productId,
        stockId: row.id,
        quantity: Number(row.quantity),
        fromType: "vendor",
        fromLabel,
        toLocationId: warehouse.id,
        toLabel: warehouse.name,
      });
    }
  }

  return { created: created.length };
}

// PART-DETAIL B2 — manual stock-add (no PO). Creates inventory_stock row(s) at
// status 'in_stock' with no po_number. acquired_at is OPTIONAL and is NOT
// force-stamped to today (unlike receiveStock) — blank stays null.
// SERIAL-1: a SERIALIZED part creates N rows of quantity 1, each requiring a
// serial; a non-serialized part is unchanged (one quantity-N row, no serial).
export type AddManualStockInput = {
  quantity: number;
  unit_cost: number;
  location?: string | null;
  acquired_at?: string | null;
  serials?: string[]; // serialized only; one per unit
};

export async function addManualStock(
  productId: string,
  input: AddManualStockInput
): Promise<{ created: number; id: string }> {
  if (!Number.isFinite(input.quantity) || input.quantity < 1) {
    throw new Error("addManualStock: quantity must be a positive integer.");
  }
  if (!Number.isFinite(input.unit_cost) || input.unit_cost < 0) {
    throw new Error("addManualStock: unit cost must be zero or greater.");
  }

  const product = await getProductRowById(productId);
  if (!product) throw new Error("addManualStock: product not found.");

  const supabase = await db();
  // MOVE-1 (CHANGE 5): manual stock lands in the default Main Warehouse.
  const warehouse = await getDefaultWarehouse();
  const serialized = isSerializedProduct(product);

  const base = {
    product_id: productId,
    unit_cost: input.unit_cost,
    location: input.location ?? null,
    status: "in_stock" as const,
    po_number: null,
    // OPTIONAL — not defaulted to today; blank stays null.
    acquired_at: input.acquired_at ?? null,
    current_location_id: warehouse?.id ?? null,
    // FIX-BATCH-O: one batch id shared by every row of this manual add.
    receive_batch_id: crypto.randomUUID(),
  };

  // PART-FIX-1: pack-expanded count (individual units) or null (per-pack).
  const expanded = packExpansion(product, input.quantity);
  const unitCount = expanded ?? input.quantity;

  let toInsert: DbInventoryStockInsert[];
  if (serialized) {
    // SERIAL-1: one row per unit, each with its serial (required). When
    // pack-expanded, a serial is required for every individual unit.
    const serials = (input.serials ?? []).map((s) => s.trim());
    if (serials.length !== unitCount || serials.some((s) => s === "")) {
      throw new Error(
        `A serial number is required for each of the ${unitCount} unit${
          unitCount === 1 ? "" : "s"
        }.`
      );
    }
    toInsert = serials.map((serial) => ({
      ...base,
      serial_number: serial,
      quantity: 1,
    }));
  } else if (expanded != null) {
    // Non-serialized, track-individual: one row per individual unit.
    toInsert = Array.from({ length: expanded }, () => ({
      ...base,
      serial_number: null,
      quantity: 1,
    }));
  } else {
    toInsert = [{ ...base, serial_number: null, quantity: input.quantity }];
  }

  const { data, error } = await supabase
    .from("inventory_stock")
    .insert(toInsert)
    .select("id, quantity");
  if (error) throw new Error(`addManualStock: ${error.message}`);
  const created = (data ?? []) as { id: string; quantity: number }[];

  // Append an origin movement (manual → warehouse) per created row.
  if (warehouse) {
    for (const row of created) {
      await recordOriginMovement({
        productId,
        stockId: row.id,
        quantity: Number(row.quantity),
        fromType: "manual",
        fromLabel: "Manual add",
        toLocationId: warehouse.id,
        toLabel: warehouse.name,
      });
    }
  }

  return { created: created.length, id: created[0]?.id ?? "" };
}

/** Patch a stock unit (status flips, etc.). Stamps updated_at. */
export async function updateStockUnit(
  id: string,
  patch: DbInventoryStockUpdate
): Promise<void> {
  const supabase = await db();

  // SERIAL-1 (CHANGE 5): a serialized part's rows are always quantity 1, so a
  // unit can never be split. Block any attempt to set quantity > 1 on a row
  // whose product is serialized.
  if (patch.quantity !== undefined && Number(patch.quantity) > 1) {
    const { data: row } = await supabase
      .from("inventory_stock")
      .select("product:inventory_products(is_serialized, tracking_mode)")
      .eq("id", id)
      .maybeSingle();
    const prod = (row as {
      product: { is_serialized: boolean; tracking_mode: string } | null;
    } | null)?.product;
    if (prod && isSerializedProduct(prod)) {
      throw new Error(
        "A serialized part's units are always quantity 1 — they can't be combined."
      );
    }
  }

  const { error } = await supabase
    .from("inventory_stock")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`updateStockUnit: ${error.message}`);
}

/** Hard-delete a stock unit. */
export async function deleteStockUnit(id: string): Promise<void> {
  const supabase = await db();
  const { error } = await supabase
    .from("inventory_stock")
    .delete()
    .eq("id", id);
  if (error) throw new Error(`deleteStockUnit: ${error.message}`);
}

// ----------------------------------------------------------------------------
// Site allocation (INV-3b). Whole-row allocation only — a unit/lot is either
// fully allocated to a site or not (partial-bulk deferred). Each transition is
// guarded by the current status so a double-allocate / double-return no-ops at
// the DB level rather than corrupting state.
// ----------------------------------------------------------------------------

// ASSIGN-LOCK (item 16a): allocateUnitToSite is REMOVED — assigning a part
// directly to a site is no longer permitted. The 'allocated' status + site_id
// column are RETAINED for historical rows (read-only display) and are still
// reversible via returnUnitToStock. Direct job / cost-center assignment lands
// with the movement ledger (Batch D).

/**
 * Return an allocated unit/lot to stock: status -> 'in_stock', site_id NULL.
 * Guarded WHERE status='allocated'.
 */
export async function returnUnitToStock(stockId: string): Promise<void> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("inventory_stock")
    .update({
      status: "in_stock",
      site_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", stockId)
    .eq("status", "allocated")
    .select("id");
  if (error) throw new Error(`returnUnitToStock: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error(
      "This unit is not currently allocated. Refresh and try again."
    );
  }
}

/**
 * F-3b: consume `qty` from an in-stock unit/lot (quote commit). Qty-aware:
 *   - status must be 'in_stock' (else "no longer available").
 *   - qty > unit.quantity → error ("insufficient stock"); never over-consume.
 *   - qty === quantity → flip the row to 'consumed' (+ traceability note).
 *   - qty <  quantity → SPLIT: reduce the source lot by qty, insert a new
 *     'consumed' row of qty carrying the same cost/location/po/supplier/date.
 * Returns the consumed row id (the source row when full-consume, the new split
 * row when partial). `ref` (e.g. the quote #) is appended to notes for trace.
 */
export async function consumeStock(
  stockUnitId: string,
  qty: number,
  opts: { ref?: string } = {}
): Promise<{ consumedRowId: string; serialNumber: string | null }> {
  if (!Number.isInteger(qty) || qty < 1) {
    throw new Error("consumeStock: qty must be a positive integer.");
  }
  const supabase = await db();

  const { data: unit, error: loadErr } = await supabase
    .from("inventory_stock")
    .select("*")
    .eq("id", stockUnitId)
    .maybeSingle();
  if (loadErr) throw new Error(`consumeStock: ${loadErr.message}`);
  if (!unit) throw new Error("consumeStock: stock unit not found.");

  const u = unit as DbInventoryStock;
  if (u.status !== "in_stock") {
    throw new Error("This unit is no longer available to commit.");
  }
  if (qty > u.quantity) {
    throw new Error(
      `Insufficient stock: only ${u.quantity} available (needed ${qty}).`
    );
  }

  const note = opts.ref ? `Committed to ${opts.ref}` : "Committed";
  const stamp = new Date().toISOString();

  if (qty === u.quantity) {
    // Full consume — flip the row in place. current_cost_center_id is left
    // untouched: a unit consumed ON a job stays that job's cost (INV-9-0).
    const mergedNotes = u.notes ? `${u.notes}\n${note}` : note;
    const { error } = await supabase
      .from("inventory_stock")
      .update({ status: "consumed", notes: mergedNotes, updated_at: stamp })
      .eq("id", stockUnitId)
      .eq("status", "in_stock");
    if (error) throw new Error(`consumeStock: ${error.message}`);
    // INV-9-0 — ledger the consumption against the unit's current position so
    // "what was consumed on which job" is auditable.
    await recordConsumptionMovement({ unit: u, stockId: stockUnitId, quantity: qty, note });
    return { consumedRowId: stockUnitId, serialNumber: u.serial_number };
  }

  // Partial — reduce the source lot, then insert a discrete consumed row.
  const { data: dec, error: decErr } = await supabase
    .from("inventory_stock")
    .update({ quantity: u.quantity - qty, updated_at: stamp })
    .eq("id", stockUnitId)
    .eq("status", "in_stock")
    // INV-FIX-1 — optimistic guard: only if the quantity we read is still the
    // quantity in the row. Two commits drawing the same lot at once can no longer
    // both succeed and over-consume it (the loser gets "no longer available").
    .eq("quantity", u.quantity)
    .select("id");
  if (decErr) throw new Error(`consumeStock/reduce: ${decErr.message}`);
  if (!dec || dec.length === 0) {
    throw new Error("This unit is no longer available to commit.");
  }

  const consumedRow: DbInventoryStockInsert = {
    product_id: u.product_id,
    unit_cost: u.unit_cost,
    serial_number: null,
    quantity: qty,
    location: u.location,
    supplier: u.supplier,
    po_number: u.po_number,
    acquired_at: u.acquired_at,
    status: "consumed",
    // INV-9-0 — carry the source's position onto the split-off consumed row.
    // Previously omitted, so a partial consume of job-placed stock nulled the
    // cost-center and the row dropped out of the job's actual material cost —
    // consuming a part silently REMOVED its cost and overstated margin. (Bulk
    // lots are the only ones that split, and their custody is always the
    // default 'in_stock', so no custody carry-over is needed.)
    current_location_id: u.current_location_id,
    current_cost_center_id: u.current_cost_center_id,
    notes: note,
  };
  const { data: ins, error: insErr } = await supabase
    .from("inventory_stock")
    .insert(consumedRow)
    .select("id")
    .single();
  if (insErr) throw new Error(`consumeStock/insert: ${insErr.message}`);
  const consumedId = (ins as { id: string }).id;
  // INV-9-0 — ledger the consumption against the source's position (the job
  // cost-center when on a job), stamped onto the new split row.
  await recordConsumptionMovement({ unit: u, stockId: consumedId, quantity: qty, note });
  // A partial consume only happens on bulk lots (serialized units are qty 1 →
  // full consume above), so the split-off consumed row carries no serial.
  return { consumedRowId: consumedId, serialNumber: null };
}

// ----------------------------------------------------------------------------
// Reports (INV-6). Aggregated server-side over the REAL inventory_stock rows so
// valuation/aging honor specific-identification (§2.4) — each unit's own
// unit_cost, NOT the avg-cost Product rollup.
// ----------------------------------------------------------------------------

export type AgingBucket = "0-30" | "31-60" | "61-90" | "90+" | "Unknown";

export interface InventoryReportData {
  // SEC-1 — every cost-derived value is null on the wire when the caller lacks
  // inventory:viewCost (never zeroed, §2.8); unit counts always render.
  totalValuation: number | null;
  valuationByCategory: { category: string; value: number | null; units: number }[];
  aging: { bucket: AgingBucket; units: number; value: number | null }[];
  /** Turnover PROXY — units/value marked consumed|retired in the last 90 days. */
  consumption90d: { value: number | null; units: number };
}

// Supabase embeds a to-one relationship as an object, but the generated types
// can widen it to an array — normalize either shape to the category string.
function embeddedCategory(embedded: unknown): string {
  let row = embedded;
  if (Array.isArray(row)) row = row[0];
  const cat = (row as { category?: string | null } | null | undefined)?.category;
  return cat && cat.trim() !== "" ? cat : "Uncategorized";
}

export async function getInventoryReportData(): Promise<InventoryReportData> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("inventory_stock")
    .select(
      "unit_cost, quantity, status, acquired_at, updated_at, inventory_products(category)"
    );
  if (error) throw new Error(`getInventoryReportData: ${error.message}`);

  const rows = data ?? [];
  const now = Date.now();
  const DAY = 86_400_000;
  const ninetyDaysAgo = now - 90 * DAY;

  // ── Valuation by category (in_stock only) ──
  const catMap = new Map<string, { value: number; units: number }>();
  let totalValuation = 0;

  // ── Aging (in_stock only) ──
  const agingOrder: AgingBucket[] = ["0-30", "31-60", "61-90", "90+", "Unknown"];
  const agingMap = new Map<AgingBucket, { units: number; value: number }>(
    agingOrder.map((b) => [b, { units: 0, value: 0 }])
  );

  // ── Consumption (90d) proxy ──
  let consumptionValue = 0;
  let consumptionUnits = 0;

  for (const r of rows) {
    const qty = Number(r.quantity);
    const lineValue = Number(r.unit_cost) * qty;

    if (r.status === "in_stock") {
      const category = embeddedCategory(r.inventory_products);
      const c = catMap.get(category) ?? { value: 0, units: 0 };
      c.value += lineValue;
      c.units += qty;
      catMap.set(category, c);
      totalValuation += lineValue;

      let bucket: AgingBucket;
      if (!r.acquired_at) {
        bucket = "Unknown";
      } else {
        const days = Math.floor((now - new Date(r.acquired_at).getTime()) / DAY);
        bucket = days <= 30 ? "0-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
      }
      const a = agingMap.get(bucket)!;
      a.units += qty;
      a.value += lineValue;
    } else if (r.status === "consumed" || r.status === "retired") {
      if (r.updated_at && new Date(r.updated_at).getTime() >= ninetyDaysAgo) {
        consumptionValue += lineValue;
        consumptionUnits += qty;
      }
    }
  }

  const valuationByCategory = Array.from(catMap.entries())
    .map(([category, v]) => ({ category, value: v.value, units: v.units }))
    .sort((a, b) => b.value - a.value);

  const aging = agingOrder.map((bucket) => ({
    bucket,
    units: agingMap.get(bucket)!.units,
    value: agingMap.get(bucket)!.value,
  }));

  return {
    totalValuation,
    valuationByCategory,
    aging,
    consumption90d: { value: consumptionValue, units: consumptionUnits },
  };
}

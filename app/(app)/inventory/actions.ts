"use server";
import { requireModule, requireAnyModule } from "@/lib/permissions/module-access";
import type { Refusal } from "@/lib/permissions/refusal";
import { can } from "@/lib/permissions/resolve";
import { inventoryCostGates, defaultCostOrZero } from "@/lib/permissions/inventory-cost";
import { canSeeProjectCost } from "@/lib/permissions/project-attributed-cost";
import { checkReason, recordStockAdjustment } from "@/lib/api/stock-adjustments";

// INV-2b — server actions for product catalog CRUD. Mirrors the
// clients/actions.ts shape: uniform ActionResult so client callers can toast
// failures without unwrapping thrown errors across the network.
//
// INV-3a — activity logging wired in. Best-effort (logActivity swallows its
// own errors) so a log write never blocks the mutation. entity_type is
// "inventory"; entity_id is the product id (stock-unit ops log against their
// product). Updates use the clients pattern: before-fetch + computeChanges +
// empty-diff skip.

import { revalidatePath } from "next/cache";
import {
  addManualStock,
  bulkCreateProducts,
  consumeStock,
  createProduct,
  deleteProduct,
  deleteStockUnit,
  getInventoryReportData,
  getProductRowById,
  listProducts,
  listStockForProduct,
  receiveStock,
  returnUnitToStock,
  updateProduct,
  updateStockUnit,
  type AddManualStockInput,
  type InventoryReportData,
  type ReceiveStockInput,
} from "@/lib/api/products";
import { deleteReceivedPurchaseOrder } from "@/lib/api/purchase-orders";
import {
  lookupBySerial,
  type SerialLookupResult,
} from "@/lib/api/inventory-serial-lookup";
import {
  createPickupSlip,
  buildPickupSlipPdfProps,
  attachSignatureToPickupSlip,
  setPickupSlipPdfPath,
  listPickupSlipsForProduct,
  getPickupSlipPdfUrl,
  type CreatePickupSlipInput,
  type PickupSlipForProduct,
} from "@/lib/api/pickup-slips";
import { renderPickupSlipPdf } from "@/lib/pdf/render-pickup-slip";
import { uploadPickupSlipPdf } from "@/lib/storage/pickup-slip-pdfs";
import { computeChanges, logActivity } from "@/lib/api/activity-log";
import { deleteAttachmentsForEntity } from "@/app/(app)/attachments/actions";
import { sendLowStockAlert } from "@/lib/auth/email";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/profile";
import { resolveFieldGates } from "@/lib/permissions/field-redaction";
import type {
  DbInventoryProductInsert,
  DbInventoryProductUpdate,
  DbInventoryStock,
  DbInventoryStockUpdate,
} from "@/lib/types/database";
import type { Product } from "@/lib/types";
import { planOldestFirst, type DrawPlan, type CommittedDraw } from "@/lib/inventory/stock-draws";

// SEC-1 — a stock row whose per-lot cost may be redacted to null on the wire.
export type RedactedStock = Omit<DbInventoryStock, "unit_cost"> & { unit_cost: number | null };

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "Unknown error";
  return { ok: false, error: message };
}

// INV-4: expose the real catalog to client components (the quote builder reads
// this so SKU search runs against live inventory instead of the empty mock
// array). Plain Product[] return — a thrown error rejects the promise and the
// caller falls back to an empty catalog.
// SEC-1: cost is redacted server-side (→ null, never zeroed) unless the caller is
// cost-trusted in EITHER consuming context — inventory:viewCost (the inventory
// pages) or quotes:viewMargin (the quote builder), since this one read feeds both.
export async function listProductsAction(): Promise<Product[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireAnyModule(["inventory", "quotes"]); if (__gate) return __gate; }
  const products = await listProducts();
  const { anyCost } = await resolveFieldGates();
  if (anyCost) return products;
  return products.map((p) => ({ ...p, cost: null, avgCost: null, quoteDefaultMargin: null }));
}

// INV-6: lazy fetch of aggregated report data (valuation / aging / consumption).
// Computed server-side over real inventory_stock rows (§2.4-accurate).
// F-2: expose a product's stock units to the quote builder's pin picker.
export async function listStockForProductAction(
  productId: string
): Promise<ActionResult<RedactedStock[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory"); if (__gate) return __gate; }
  try {
    const rows = await listStockForProduct(productId);
    const { anyCost } = await resolveFieldGates();
    // SEC-1 — per-lot unit_cost is redacted (→ null) for non-cost-trusted callers.
    // Cost-leak fix — a lot sitting on a project cost centre also needs projects:viewCost.
    const projectCost = await canSeeProjectCost();
    const data: RedactedStock[] = rows.map((s) =>
      anyCost && (!s.current_cost_center_id || projectCost) ? s : { ...s, unit_cost: null }
    );
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

// F-3b: commit (consume) qty from a pinned stock unit when a quote is
// committed/converted. productId is supplied by the caller (the quote line) for
// the activity log. Qty-aware consume/split lives in lib/api consumeStock.
// INV-2: also returns the unit's serialNumber (null for bulk lots) so the
// caller can snapshot it onto the committed quote line.
export async function commitStockUnitAction(
  stockUnitId: string,
  productId: string,
  qty: number,
  ref: string
): Promise<ActionResult<{ consumedRowId: string; serialNumber: string | null }>> {
  try {
    // INV-FIX-1 — consuming stock is an inventory write: gate it on inventory:edit,
    // the same permission the builder's "Commit stock" button requires. (It had no
    // server-side gate, so any signed-in user could call it directly.)
    const denied = await requireStockCommit();
    if (denied) return { ok: false, error: denied };
    const result = await consumeStock(stockUnitId, qty, { ref });
    await logActivity("inventory", productId, "update", {
      committed: { from: null, to: `${qty} → ${ref}` },
      stock_unit: { from: stockUnitId, to: result.consumedRowId },
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: result };
  } catch (e) {
    return fail(e);
  }
}

// INV-2: read-level gate for serial lookup — mirrors requireInventoryAdmin but
// checks inventory:view (the base permission every inventory-facing role has).
async function requireInventoryView(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("inventory", "view"))) {
    return "You don't have permission to view inventory.";
  }
  return null;
}

// INV-2: global serial-number lookup for the command palette. Gated on
// inventory:view; empty query short-circuits to [] inside lookupBySerial.
export async function lookupBySerialAction(
  query: string
): Promise<ActionResult<SerialLookupResult[]>> {
  try {
    const denied = await requireInventoryView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await lookupBySerial(query) };
  } catch (e) {
    return fail(e);
  }
}

// ── Pickup slips (INV-3) ────────────────────────────────────────────────────

// Operational write gate — issuing/signing a slip is the same posture as moving
// stock (inventory:edit; Admin + PM).
async function requireInventoryEdit(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("inventory", "edit"))) {
    return "You don't have permission to issue pickup slips.";
  }
  return null;
}

function profileDisplayName(me: {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string;
}): string {
  return (
    me.display_name?.trim() ||
    [me.first_name, me.last_name].filter(Boolean).join(" ").trim() ||
    me.email
  );
}

// Render the slip PDF (whatever its current signed/unsigned state), upload it to
// the private bucket, and persist the path. Returns the path + a signed URL.
// Shared by create/sign/render actions; caller must have gated already.
async function renderAndStoreSlip(
  slipId: string
): Promise<{ pdfPath: string; signedUrl: string | null }> {
  const props = await buildPickupSlipPdfProps(slipId);
  const pdf = await renderPickupSlipPdf(props);
  const up = await uploadPickupSlipPdf(slipId, props.slip.slip_number, pdf);
  await setPickupSlipPdfPath(slipId, up.path);
  return { pdfPath: up.path, signedUrl: up.signedUrl };
}

// INV-3: create a pickup slip (+ snapshotted lines) for issued stock. Stamps
// issued_by / issued_by_name from the signed-in user. Renders an initial
// (unsigned) PDF so a slip always has a printable artifact.
export async function createPickupSlipAction(
  input: Omit<CreatePickupSlipInput, "issuedById" | "issuedByName">
): Promise<
  ActionResult<{ slipId: string; slipNumber: string; signedUrl: string | null }>
> {
  try {
    const denied = await requireInventoryEdit();
    if (denied) return { ok: false, error: denied };
    const me = await getCurrentProfile();

    const { slipId, slipNumber } = await createPickupSlip({
      ...input,
      issuedById: me?.id ?? null,
      issuedByName: me ? profileDisplayName(me) : null,
    });

    await logActivity("pickup_slip", slipId, "create", {
      slip_number: { from: null, to: slipNumber },
      recipient: { from: null, to: `${input.recipientType}:${input.recipientName}` },
    });

    // Best-effort initial (unsigned) render so the slip is printable immediately.
    let signedUrl: string | null = null;
    try {
      const r = await renderAndStoreSlip(slipId);
      signedUrl = r.signedUrl;
    } catch {
      /* PDF is regenerated on sign / explicit render — non-fatal here. */
    }

    revalidatePath("/inventory");
    return { ok: true, data: { slipId, slipNumber, signedUrl } };
  } catch (e) {
    return fail(e);
  }
}

// INV-3: attach a drawn-signature PNG data URL to a slip and re-render its PDF.
export async function signPickupSlipAction(
  slipId: string,
  signatureDataUrl: string
): Promise<ActionResult<{ pdfPath: string; signedUrl: string | null }>> {
  try {
    const denied = await requireInventoryEdit();
    if (denied) return { ok: false, error: denied };
    if (!signatureDataUrl.startsWith("data:image/")) {
      return { ok: false, error: "Invalid signature image." };
    }
    await attachSignatureToPickupSlip({ slipId, signatureDataUrl });
    await logActivity("pickup_slip", slipId, "update", {
      signature: { from: null, to: "captured" },
    });
    const stored = await renderAndStoreSlip(slipId);
    revalidatePath("/inventory");
    return { ok: true, data: stored };
  } catch (e) {
    return fail(e);
  }
}

// INV-3: (re)render a slip's PDF and return a signed URL. Gated on view so any
// inventory-facing role can pull a fresh link.
export async function renderPickupSlipPdfAction(
  slipId: string
): Promise<ActionResult<{ pdfPath: string; signedUrl: string | null }>> {
  try {
    const denied = await requireInventoryView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await renderAndStoreSlip(slipId) };
  } catch (e) {
    return fail(e);
  }
}

// INV-9-3: the pickup slips that issued a given product (read-only panel on the
// product detail page). Gated on inventory:view.
export async function listPickupSlipsForProductAction(
  productId: string
): Promise<ActionResult<PickupSlipForProduct[]>> {
  try {
    const denied = await requireInventoryView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await listPickupSlipsForProduct(productId) };
  } catch (e) {
    return fail(e);
  }
}

// INV-9-3: a fresh signed URL to a stored pickup-slip PDF (never expose the
// bucket to the browser). Gated on inventory:view.
export async function getPickupSlipPdfUrlAction(
  slipId: string
): Promise<ActionResult<{ url: string | null }>> {
  try {
    const denied = await requireInventoryView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: { url: await getPickupSlipPdfUrl(slipId) } };
  } catch (e) {
    return fail(e);
  }
}

// DASH-2 SECURITY FIX — this was ungated. Inventory valuation/aging is inventory
// data; require inventory:view (the base tier every inventory-facing role holds).
export async function getInventoryReportDataAction(): Promise<InventoryReportData | Refusal> {
  const denied = await requireInventoryView();
  // PERM-ENFORCE-1 — a clean refusal, not a thrown error (a crash to the caller).
  if (denied) return { ok: false, error: denied };
  const report = await getInventoryReportData();
  // SEC-1 — the report is accessible at inventory:view, but its cost-derived
  // VALUE columns (valuation, category value, aging value, 90d consumption
  // value) require inventory:viewCost. Redact to null (never zeroed §2.8) for
  // callers without it; the ReportsTab also hides these behind `showCost`.
  const { inventoryCost } = await resolveFieldGates();
  if (inventoryCost) return report;
  return {
    ...report,
    totalValuation: null,
    valuationByCategory: report.valuationByCategory.map((c) => ({
      ...c,
      value: null,
    })),
    aging: report.aging.map((a) => ({ ...a, value: null })),
    consumption90d: { ...report.consumption90d, value: null },
  };
}

// INV-5: on-demand low-stock report. Computes stock<=reorderPoint inline over
// the catalog (same definition as the UI's lowStockCount) and emails the
// signed-in user. Not a data change — no logActivity.
export async function emailLowStockReportAction(): Promise<{
  sent: boolean;
  count: number;
  to?: string;
  reason?: string;
  /** PERM-ENFORCE-1 — set on a refusal, like every other action. */
  ok?: false;
  error?: string;
}> {
  try {
    // DASH-2 SECURITY FIX — was ungated; requires inventory:view.
    const denied = await requireInventoryView();
    if (denied) return { sent: false, count: 0, reason: denied, ok: false, error: denied };
    const products = await listProducts();
    const low = products.filter((p) => p.stock <= p.reorderPoint);
    if (low.length === 0) {
      return { sent: false, count: 0, reason: "No items at or below their low-stock threshold" };
    }

    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const to = user?.email;
    if (!to) {
      return {
        sent: false,
        count: low.length,
        reason: "No email on your account",
      };
    }

    await sendLowStockAlert(
      to,
      low.map((p) => ({
        sku: p.sku,
        name: p.name,
        stock: p.stock,
        reorderPoint: p.reorderPoint,
      }))
    );
    return { sent: true, count: low.length, to };
  } catch (e) {
    return {
      sent: false,
      count: 0,
      reason: e instanceof Error ? e.message : "Failed to send report",
    };
  }
}

export async function createProductAction(
  input: DbInventoryProductInsert
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "create" }); if (__gate) return __gate; }
  try {
    // PERM-GRANULAR-1 2.2 — setting a cost needs inventory:editCost.
    const { canEditCost } = await inventoryCostGates();
    const product = await createProduct(canEditCost ? input : { ...input, default_unit_cost: null });
    await logActivity("inventory", product.id, "create", {});
    revalidatePath("/inventory");
    return { ok: true, data: { id: product.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateProductAction(
  id: string,
  patch: DbInventoryProductUpdate
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "edit" }); if (__gate) return __gate; }
  try {
    // Fetch the row BEFORE mutating so we can compute the diff (ACT-1 pattern).
    const before = await getProductRowById(id);
    if (!before) return { ok: false, error: "Product not found" };

    // PERM-GRANULAR-1 2.2 — restore-on-save: without inventory:editCost the stored cost
    // is kept (a redacted form sends null, which used to blank the real cost).
    const { canEditCost } = await inventoryCostGates();
    if (!canEditCost && "default_unit_cost" in patch) {
      patch = { ...patch };
      delete patch.default_unit_cost;
    }
    const product = await updateProduct(id, patch);

    const changes = computeChanges(
      before as unknown as Record<string, unknown>,
      patch as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("inventory", id, "update", changes);
    }

    revalidatePath("/inventory");
    revalidatePath(`/inventory/${id}`);
    return { ok: true, data: { id: product.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteProductAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    // PARTS-1: gate deletion on the inventory:delete permission (UI gates the
    // button too; this is the authoritative server-side check).
    const me = await getCurrentProfile();
    if (!me || !(await can("inventory", "delete"))) {
      return { ok: false, error: "You don't have permission to delete parts." };
    }
    // ATTACH-1: remove this product's attachments (objects + rows) first so
    // they don't orphan. Best-effort — a storage hiccup never blocks the
    // product delete.
    await deleteAttachmentsForEntity("product", id).catch(() => {});
    await deleteProduct(id);
    await logActivity("inventory", id, "delete", {});
    revalidatePath("/inventory");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

export async function importProductsAction(
  rows: DbInventoryProductInsert[]
): Promise<ActionResult<{ created: number; skipped: string[] }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "create" }); if (__gate) return __gate; }
  try {
    // PERM-GRANULAR-1 2.2 — imported costs need inventory:editCost.
    const { canEditCost } = await inventoryCostGates();
    const { created, createdIds, skipped } = await bulkCreateProducts(
      canEditCost ? rows : rows.map((r) => ({ ...r, default_unit_cost: null }))
    );
    for (const id of createdIds) {
      await logActivity("inventory", id, "create", {
        via: { from: null, to: "import" },
      });
    }
    revalidatePath("/inventory");
    // Keep the public shape { created, skipped } — createdIds is internal.
    return { ok: true, data: { created, skipped } };
  } catch (e) {
    return fail(e);
  }
}

// ── Stock units (INV-2d) ───────────────────────────────────────────────────

// PART-DETAIL B2 (item 14): manual stock-add — no PO required, date optional.
// PERM-GRANULAR-1 Step 3 addendum — its own switch, inventory:adjustStock ("add or
// remove stock manually"), and a MANDATORY reason recorded with who and when
// (stock_adjustments, migration 0159).
export async function addManualStockAction(
  productId: string,
  input: AddManualStockInput & { reason: string }
): Promise<ActionResult<{ created: number; id: string }>> {
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("inventory", "adjustStock"))) {
      return { ok: false, error: "You don't have permission to add stock manually." };
    }
    const why = checkReason(input.reason);
    if (!why.ok) return { ok: false, error: why.error };
    const { reason: _reason, ...stockInput } = input;
    void _reason;
    input = stockInput as typeof input;
    // PERM-GRANULAR-1 2.2 — the lot cost is the caller's only with inventory:editCost.
    const { canEditCost } = await inventoryCostGates();
    const result = await addManualStock(
      productId,
      canEditCost ? input : { ...input, unit_cost: await defaultCostOrZero(productId) }
    );
    await logActivity("inventory", productId, "update", {
      manual_stock_added: { from: null, to: result.id },
    });
    await recordStockAdjustment({
      kind: "manual_add",
      productId,
      productLabel: (await getProductRowById(productId))?.name ?? null,
      quantity: Number(stockInput.quantity),
      stockIds: [result.id],
      reason: why.reason,
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: result };
  } catch (e) {
    return fail(e);
  }
}

// PART-DETAIL B2 (item 15): reverse an entire received PO. Gated admin-level;
// blocks when any unit has left stock (clear message), never partial-corrupts.
// PERM-GRANULAR-1 Step 3 addendum — its own switch, inventory:reverseReceipt, and a
// MANDATORY reason recorded with who and when (stock_adjustments, migration 0159).
export async function deleteReceivedPurchaseOrderAction(
  poNumber: string,
  productId: string,
  reason: string
): Promise<ActionResult<{ deletedRows: number; poNumber: string }>> {
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("inventory", "reverseReceipt"))) {
      return { ok: false, error: "You don't have permission to reverse a received purchase order." };
    }
    const why = checkReason(reason);
    if (!why.ok) return { ok: false, error: why.error };
    const result = await deleteReceivedPurchaseOrder(poNumber);
    await recordStockAdjustment({
      kind: "receipt_reversal",
      productId,
      productLabel: (await getProductRowById(productId))?.name ?? null,
      quantity: -Number(result.deletedRows),
      poNumber,
      reason: why.reason,
    });
    await logActivity("inventory", productId, "update", {
      receipt_reversed: { from: poNumber, to: null },
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    revalidatePath("/purchase-orders");
    return { ok: true, data: result };
  } catch (e) {
    return fail(e);
  }
}

export async function receiveStockAction(
  productId: string,
  input: ReceiveStockInput
): Promise<ActionResult<{ created: number }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "edit" }); if (__gate) return __gate; }
  try {
    // PERM-GRANULAR-1 2.2 — the lot cost is the caller's only with inventory:editCost.
    const { canEditCost } = await inventoryCostGates();
    const result = await receiveStock(
      productId,
      canEditCost ? input : { ...input, unit_cost: await defaultCostOrZero(productId) }
    );
    await logActivity("inventory", productId, "update", {
      received: { from: null, to: result.created },
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: result };
  } catch (e) {
    return fail(e);
  }
}

export async function updateStockUnitAction(
  unitId: string,
  productId: string,
  patch: DbInventoryStockUpdate
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "edit" }); if (__gate) return __gate; }
  try {
    // PERM-GRANULAR-1 2.2 — restore-on-save for the lot cost.
    const { canEditCost } = await inventoryCostGates();
    if (!canEditCost && "unit_cost" in patch) {
      patch = { ...patch };
      delete patch.unit_cost;
    }
    await updateStockUnit(unitId, patch);
    await logActivity("inventory", productId, "update", {
      unit: { from: null, to: unitId },
      ...Object.fromEntries(
        Object.entries(patch).map(([k, v]) => [k, { from: null, to: v ?? null }])
      ),
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: { id: unitId } };
  } catch (e) {
    return fail(e);
  }
}

// PERM-GRANULAR-1 Step 3 addendum — removing a unit is "remove stock manually":
// inventory:adjustStock (was inventory:delete, held by the same roles), with a MANDATORY
// reason recorded with who and when (stock_adjustments, migration 0159).
export async function deleteStockUnitAction(
  unitId: string,
  productId: string,
  reason: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "adjustStock" }); if (__gate) return __gate; }
  try {
    const why = checkReason(reason);
    if (!why.ok) return { ok: false, error: why.error };
    await deleteStockUnit(unitId);
    await recordStockAdjustment({
      kind: "manual_remove",
      productId,
      productLabel: (await getProductRowById(productId))?.name ?? null,
      quantity: -1,
      stockIds: [unitId],
      reason: why.reason,
    });
    await logActivity("inventory", productId, "update", {
      unit_removed: { from: unitId, to: null },
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: { id: unitId } };
  } catch (e) {
    return fail(e);
  }
}

// ── Site allocation (INV-3b) ───────────────────────────────────────────────

// ASSIGN-LOCK (item 16a): allocateUnitAction is REMOVED — a part can no longer
// be assigned directly to a site. Job / cost-center assignment lands with the
// movement ledger (Batch D). returnUnitAction is kept so historically
// site-allocated units can still be returned to stock.

export async function returnUnitAction(
  stockId: string,
  productId: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("inventory", { resource: "inventory", action: "edit" }); if (__gate) return __gate; }
  try {
    await returnUnitToStock(stockId);
    await logActivity("inventory", productId, "update", {
      returned: { from: "allocated", to: "in_stock" },
    });
    revalidatePath(`/inventory/${productId}`);
    revalidatePath("/inventory");
    return { ok: true, data: { id: stockId } };
  } catch (e) {
    return fail(e);
  }
}

// ── INV-FIX-1 — oldest-first, multi-lot stock draws for quote lines ──────────

async function requireStockCommit(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("inventory", "edit"))) {
    return "You don't have permission to commit stock.";
  }
  return null;
}

/**
 * Plan `qty` of a product oldest-receipt-first across its warehouse lots
 * (lib/inventory/stock-draws.ts). `reserved` = what this quote's OTHER
 * uncommitted lines already plan from each lot. SEC-1: a plan carries lot costs,
 * so it is only offered to cost-trusted callers (the same anyCost gate as the
 * stock list) — everyone else keeps the catalog estimate, labelled as such.
 */
export async function planStockDrawsAction(input: {
  productId: string;
  qty: number;
  reserved?: Record<string, number>;
}): Promise<ActionResult<DrawPlan>> {
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("inventory", "view"))) {
      return { ok: false, error: "You don't have permission to view inventory." };
    }
    const { anyCost } = await resolveFieldGates();
    if (!anyCost) return { ok: false, error: "Stock costs aren't visible to your role." };
    const lots = await listStockForProduct(input.productId);
    return {
      ok: true,
      data: planOldestFirst(lots, input.qty, new Map(Object.entries(input.reserved ?? {}))),
    };
  } catch (e) {
    return fail(e);
  }
}

export interface DrawCommitResult {
  committed: CommittedDraw[];
  /** The first draw that failed, if any — the ones before it are committed. */
  error: string | null;
}

/**
 * Commit a quote line's planned draws: consume each lot in order. Each consume is
 * the existing consumeStock (split-or-flip, consumption movement logged). A draw
 * that fails (lot gone / short since it was planned) STOPS the line there — it is
 * never silently re-planned onto a different lot at a different cost; the draws
 * already consumed are returned so they're recorded and never consumed twice.
 */
export async function commitStockDrawsAction(input: {
  productId: string;
  ref: string;
  draws: { stockId: string; qty: number }[];
}): Promise<ActionResult<DrawCommitResult>> {
  try {
    const denied = await requireStockCommit();
    if (denied) return { ok: false, error: denied };
    const { anyCost } = await resolveFieldGates();
    const lots = new Map((await listStockForProduct(input.productId)).map((l) => [l.id, l]));
    const committed: CommittedDraw[] = [];
    let error: string | null = null;
    for (const d of input.draws) {
      const lot = lots.get(d.stockId);
      if (!lot) {
        error = "A planned stock lot no longer exists — re-plan this line.";
        break;
      }
      try {
        const r = await consumeStock(d.stockId, d.qty, { ref: input.ref });
        committed.push({
          sourceStockId: d.stockId,
          consumedRowId: r.consumedRowId,
          qty: d.qty,
          // SEC-1 — the committed cost goes back only to cost-trusted callers.
          unitCost: anyCost ? Number(lot.unit_cost) : null,
          serialNumber: r.serialNumber,
        });
      } catch (e) {
        error = `${e instanceof Error ? e.message : String(e)} Re-plan this line.`;
        break;
      }
    }
    if (committed.length > 0) {
      await logActivity("inventory", input.productId, "update", {
        committed: {
          from: null,
          to: `${committed.reduce((s, c) => s + c.qty, 0)} → ${input.ref} from ${committed.length} lot${committed.length === 1 ? "" : "s"}`,
        },
        lots: { from: null, to: committed.map((c) => `${c.qty} from ${c.sourceStockId}`).join(", ") },
      });
      revalidatePath(`/inventory/${input.productId}`);
      revalidatePath("/inventory");
    }
    return { ok: true, data: { committed, error } };
  } catch (e) {
    return fail(e);
  }
}

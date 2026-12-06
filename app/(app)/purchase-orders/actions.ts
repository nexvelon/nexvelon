"use server";
import { requireModule } from "@/lib/permissions/module-access";
import type { Refusal } from "@/lib/permissions/refusal";
import { can } from "@/lib/permissions/resolve";
import { inventoryCostGates, restorePoLineCosts } from "@/lib/permissions/inventory-cost";
import {
  canSeeProjectCost,
  isProjectTagged,
  projectAttributedGates,
  redactRowsCost,
} from "@/lib/permissions/project-attributed-cost";

// PO-2 — purchase-orders server actions. Mirrors vendors/clients actions:
// uniform ActionResult, inventory-resource permission gate, best-effort activity
// logging with a computeChanges header diff on update.

import { revalidatePath } from "next/cache";
import {
  assertPoJobAttribution,
  buildPurchaseOrderPdfProps,
  createPurchaseOrder,
  deletePurchaseOrder,
  getLastVendorIdForProduct,
  getPurchaseOrderById,
  redactPurchaseOrderDetailCosts,
  getPurchaseOrders,
  receivePurchaseOrderLines,
  resolvePurchaseOrderOpco,
  setPurchaseOrderStatus,
  stampPurchaseOrder,
  updatePurchaseOrder,
  type PurchaseOrderDetail,
  type PurchaseOrderListRow,
  type PurchaseOrderWrite,
  type ReceiptInput,
} from "@/lib/api/purchase-orders";
import type { PurchaseOrderDocumentProps } from "@/components/modules/purchase-orders/PurchaseOrderDocument";
import { getVendorById } from "@/lib/api/vendors";
import { resolveCurrentSender } from "@/lib/email/dispatch";
import { getEmailAddresses, orderAddressForOpco } from "@/lib/email/addresses";
import { renderPurchaseOrderPdf } from "@/lib/pdf/render-po";
import { uploadPoPdf } from "@/lib/storage/po-pdfs";
import { sendPurchaseOrderEmail } from "@/lib/auth/email";
import { computeChanges, logActivity } from "@/lib/api/activity-log";
import { getCurrentProfile } from "@/lib/auth/profile";
import { type Action } from "@/lib/permissions";
import type { DbPurchaseOrderStatus } from "@/lib/types/database";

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

async function requireInventory(
  action: Action
): Promise<{ ok: false; error: string } | null> {
  const me = await getCurrentProfile();
  if (!me) return { ok: false, error: "You're not signed in." };
  if (!(await can("inventory", action))) {
    return {
      ok: false,
      error: "You don't have permission to manage purchase orders.",
    };
  }
  return null;
}

function validate(input: PurchaseOrderWrite): { ok: false; error: string } | null {
  const vendorId = (input.header as { vendor_id?: string }).vendor_id;
  if (!vendorId || vendorId.trim() === "") {
    return { ok: false, error: "A vendor is required." };
  }
  if (!input.lines || input.lines.length === 0) {
    return { ok: false, error: "Add at least one line." };
  }
  for (const l of input.lines) {
    if (!Number.isFinite(l.quantity) || l.quantity < 1) {
      return { ok: false, error: "Every line needs a quantity of 1 or more." };
    }
    const hasDesc = (l.description ?? "").trim() !== "";
    if (!l.product_id && !hasDesc) {
      return { ok: false, error: "Every line needs a product or a description." };
    }
  }
  return null;
}

export async function listPurchaseOrdersAction(): Promise<
  ActionResult<PurchaseOrderListRow[]>
> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const orders = await getPurchaseOrders();
    // SEC-1 — the PO total is Σ qty×unit_cost; strip it from the wire when the
    // caller lacks inventory:viewCost (null, not zeroed §2.8), matching the
    // list surfaces that already gate this column.
    // Cost-leak fix — a PO tagged to a project or job also needs projects:viewCost.
    const g = await projectAttributedGates(can("inventory", "viewCost"));
    return { ok: true, data: redactRowsCost(orders, "total", g) };
  } catch (e) {
    return fail(e);
  }
}

// PO-2 / SEC-2 — assemble the props for the PO PDF. A purchase order IS a cost
// document by nature: unit costs, line totals, subtotal, tax and grand total are
// its primary content. Rather than field-strip a document whose purpose is cost,
// gate the WHOLE document on inventory:viewCost — a caller who cannot see costs
// on screen cannot generate the cost document either. (Was inventory:view, which
// let any inventory-view role pull full costs via this action.)
export async function getPurchaseOrderPdfPropsAction(
  id: string
): Promise<ActionResult<PurchaseOrderDocumentProps>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const gate = await requireInventory("viewCost");
    if (gate) return gate;
    // Cost-leak fix — the PO document of a project/job PO is project cost too.
    const head = await getPurchaseOrderById(id);
    if (head && isProjectTagged(head.header) && !(await canSeeProjectCost())) {
      return {
        ok: false,
        error: "This purchase order is on a project, so its costs need the projects:viewCost permission.",
      };
    }
    return { ok: true, data: await buildPurchaseOrderPdfProps(id) };
  } catch (e) {
    return fail(e);
  }
}

// SEC-2 — the PO detail carries per-line unit_cost + totals (it is the purchase
// order document). This action was UNGATED, so any authenticated caller could
// read full costs. Gate it on inventory:viewCost, consistent with the PDF and
// the SEC-1 list redaction — a PO is a cost document, gated whole.
export async function getPurchaseOrderAction(
  id: string
): Promise<ActionResult<PurchaseOrderDetail>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const gate = await requireInventory("viewCost");
    if (gate) return gate;
    const detail = await getPurchaseOrderById(id);
    if (!detail) return { ok: false, error: "Purchase order not found" };
    // Cost-leak fix — a project/job PO is still shown (Warehouse receives it), but its
    // costs are blanked without projects:viewCost.
    if (isProjectTagged(detail.header) && !(await canSeeProjectCost())) {
      return { ok: true, data: redactPurchaseOrderDetailCosts(detail) };
    }
    return { ok: true, data: detail };
  } catch (e) {
    return fail(e);
  }
}

// REORDER-1 — last PO vendor for a part (read; authenticated). Used to prefill
// the Reorder dialog's vendor.
export async function getLastVendorIdForProductAction(
  productId: string
): Promise<string | null | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  return getLastVendorIdForProduct(productId);
}

export async function createPurchaseOrderAction(
  input: PurchaseOrderWrite
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const denied = await requireInventory("create");
    if (denied) return denied;
    const invalid = validate(input);
    if (invalid) return invalid;
    // PROJ2-4c — validate optional Project/Job attribution before writing.
    await assertPoJobAttribution(input.header);

    // PERM-GRANULAR-1 2.2 — line costs are the caller's only with inventory:editCost;
    // otherwise each line takes its product's default cost.
    const { canEditCost } = await inventoryCostGates();
    if (!canEditCost) input = { ...input, lines: await restorePoLineCosts(input.lines) };

    const po = await createPurchaseOrder(input);
    await logActivity("purchase_order", po.id, "create", {
      ...(input.header.project_id
        ? { project: { from: null, to: input.header.project_id } }
        : {}),
      ...(input.header.job_id
        ? { job: { from: null, to: input.header.job_id } }
        : {}),
    });
    revalidatePath("/purchase-orders");
    return { ok: true, data: { id: po.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updatePurchaseOrderAction(
  id: string,
  input: PurchaseOrderWrite
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const denied = await requireInventory("edit");
    if (denied) return denied;
    const invalid = validate(input);
    if (invalid) return invalid;
    await assertPoJobAttribution(input.header);

    const before = await getPurchaseOrderById(id);
    if (!before) return { ok: false, error: "Purchase order not found" };

    // PERM-GRANULAR-1 2.2 — restore-on-save: without inventory:editCost each line keeps
    // its stored cost (a redacted drawer sends null / 0); new lines take the default.
    // Cost-leak fix — the same when the PO is (or was) on a project and the caller can't
    // see project cost: their drawer showed no costs, so it can't change them either.
    const { canEditCost } = await inventoryCostGates();
    const projectBlind =
      (isProjectTagged(before.header) || isProjectTagged(input.header)) && !(await canSeeProjectCost());
    if (!canEditCost || projectBlind) {
      input = { ...input, lines: await restorePoLineCosts(input.lines, before.lines) };
    }

    const po = await updatePurchaseOrder(id, input);

    // Header-level diff only (lines are full-replaced; not diffed here).
    const changes = computeChanges(
      before.header as unknown as Record<string, unknown>,
      input.header as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("purchase_order", id, "update", changes);
    }

    revalidatePath("/purchase-orders");
    return { ok: true, data: { id: po.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deletePurchaseOrderAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const denied = await requireInventory("delete");
    if (denied) return denied;

    const removed = await deletePurchaseOrder(id);
    if (!removed) return { ok: false, error: "Purchase order not found" };

    await logActivity("purchase_order", id, "delete", {});
    revalidatePath("/purchase-orders");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

// ─── PO-3: status transitions ────────────────────────────────────────────
// Shared core: edit-gate, load current status, run the (validated) transition
// via setPurchaseOrderStatus, log "prev→next", revalidate. The transition map
// in lib/api/purchase-orders.ts is the source of truth for legality; callers
// pass the target status (+ any extra precondition).
async function transitionStatus(
  id: string,
  next: DbPurchaseOrderStatus,
  opts: { adminOnly?: boolean; precheck?: (d: PurchaseOrderDetail) => string | null } = {}
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireInventory("edit");
    if (denied) return denied;
    if (opts.adminOnly) {
      const me = await getCurrentProfile();
      if (!me || me.role !== "Admin") {
        return { ok: false, error: "Only admins can reopen a purchase order." };
      }
    }

    const detail = await getPurchaseOrderById(id);
    if (!detail) return { ok: false, error: "Purchase order not found" };
    const prev = detail.header.status;

    if (opts.precheck) {
      const msg = opts.precheck(detail);
      if (msg) return { ok: false, error: msg };
    }

    await setPurchaseOrderStatus(id, next); // validates the transition map
    await logActivity("purchase_order", id, "update", {
      status: { from: prev, to: next },
    });
    revalidatePath("/purchase-orders");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

// PO-4 — success may carry a non-fatal warning (PDF/upload/email best-effort).
export type IssueActionResult =
  | { ok: true; data: { id: string }; warning?: string }
  | { ok: false; error: string };

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * PO-4 — draft → issued, then (best-effort) render the PO PDF, upload it to
 * Storage, and email it to the vendor's sales rep from the configured sender.
 *
 * Ordering guarantees:
 *   1. Prechecks (status / lines / vendor recipient) run BEFORE any write, so a
 *      failed check has zero side effects.
 *   2. The status flip (+ issued_at) is the atomic commit — if it throws,
 *      nothing else runs.
 *   3. PDF render / upload / email are additive: a failure never unwinds the
 *      issue; it's surfaced as a warning so the admin knows to retry.
 */
export async function issuePurchaseOrderAction(
  id: string
): Promise<IssueActionResult> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const denied = await requireInventory("edit");
    if (denied) return denied;

    const detail = await getPurchaseOrderById(id);
    if (!detail) return { ok: false, error: "Purchase order not found" };
    if (detail.header.status !== "draft")
      return { ok: false, error: "Only draft purchase orders can be issued." };
    if (detail.lines.length === 0)
      return { ok: false, error: "Add at least one line before issuing." };

    // Recipient must exist BEFORE any state change.
    const vendor = await getVendorById(detail.header.vendor_id);
    if (!vendor) return { ok: false, error: "Vendor not found." };
    const recipientEmail = vendor.sales_rep_email ?? vendor.email;
    if (!recipientEmail) {
      return {
        ok: false,
        error:
          "This vendor has no sales rep email or general email. Add one before issuing.",
      };
    }

    // Atomic gate: transition + stamp issued_at (validates the transition map).
    const now = new Date().toISOString();
    await setPurchaseOrderStatus(id, "issued", { issued_at: now });

    // Best-effort artifacts.
    const bestEffortErrors: string[] = [];
    let pdfPath: string | null = null;
    let emailId: string | null = null;

    try {
      const props = await buildPurchaseOrderPdfProps(id);
      const pdf = await renderPurchaseOrderPdf(props);

      try {
        const up = await uploadPoPdf(id, detail.header.po_number, pdf);
        pdfPath = up.path;
      } catch (err) {
        bestEffortErrors.push(`PDF upload failed: ${errMsg(err)}`);
      }

      try {
        const sender = await resolveCurrentSender();
        // MAIL-2 / §2.6 — send from the PO's per-opco order address.
        const opco = await resolvePurchaseOrderOpco(detail.header);
        const fromAddress = orderAddressForOpco(await getEmailAddresses(), opco);
        const sent = await sendPurchaseOrderEmail({
          to: recipientEmail,
          sender,
          fromAddress,
          poNumber: detail.header.po_number,
          vendorName: vendor.name,
          salesRepName: vendor.sales_rep_name,
          pdfBuffer: pdf,
          pdfFilename: `PO_${detail.header.po_number}.pdf`,
          entityId: id,
          sentBy: sender?.id ?? null,
        });
        emailId = sent.id;
        await stampPurchaseOrder(id, {
          sent_at: new Date().toISOString(),
          sent_to_email: recipientEmail,
        });
      } catch (err) {
        bestEffortErrors.push(`Email send failed: ${errMsg(err)}`);
      }
    } catch (err) {
      bestEffortErrors.push(`PDF render failed: ${errMsg(err)}`);
    }

    // Audit — persists now that PO-1 widened the activity_log entity_type CHECK.
    // activity_log.changes is a flat map of column → {from,to}, so the issue
    // metadata is encoded as from:null → to:<value> entries.
    await logActivity("purchase_order", id, "update", {
      status: { from: "draft", to: "issued" },
      emailed_to: { from: null, to: emailId ? recipientEmail : null },
      pdf_stored: { from: null, to: pdfPath },
      best_effort_errors: {
        from: null,
        to: bestEffortErrors.length ? bestEffortErrors.join("; ") : null,
      },
    });

    revalidatePath("/purchase-orders");

    if (bestEffortErrors.length) {
      return {
        ok: true,
        data: { id },
        warning: `Issued, but: ${bestEffortErrors.join("; ")}`,
      };
    }
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

/** → cancelled (from draft / issued / partially_received). */
export async function cancelPurchaseOrderAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  return transitionStatus(id, "cancelled");
}

/** → closed (from issued / partially_received / received). */
export async function closePurchaseOrderAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  return transitionStatus(id, "closed");
}

/** issued → draft. Admin only (reopen for re-editing). */
export async function reopenPurchaseOrderAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  return transitionStatus(id, "draft", { adminOnly: true });
}

/**
 * PO-4 — receive stock against PO lines. Gated by inventory "edit" (same posture
 * as the other PO mutations + receiveStock's callers). Only an issued or
 * partially_received PO can be received into.
 */
export async function receivePurchaseOrderAction(
  poId: string,
  receipts: ReceiptInput[]
): Promise<ActionResult<{ id: string; status: DbPurchaseOrderStatus }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("purchaseOrders"); if (__gate) return __gate; }
  try {
    const denied = await requireInventory("edit");
    if (denied) return denied;

    const detail = await getPurchaseOrderById(poId);
    if (!detail) return { ok: false, error: "Purchase order not found" };
    const status = detail.header.status;
    if (status !== "issued" && status !== "partially_received") {
      return {
        ok: false,
        error: `A ${status} purchase order can't be received into.`,
      };
    }

    const valid = receipts.filter((r) => Number(r.quantity) > 0);
    if (valid.length === 0) {
      return { ok: false, error: "Enter a quantity to receive on at least one line." };
    }

    const updated = await receivePurchaseOrderLines(poId, valid);

    const units = valid.reduce((s, r) => s + Number(r.quantity), 0);
    await logActivity("purchase_order", poId, "update", {
      received: {
        from: status,
        to: `${updated.status} (+${units} unit${units === 1 ? "" : "s"} across ${valid.length} line${valid.length === 1 ? "" : "s"})`,
      },
    });

    revalidatePath("/purchase-orders");
    revalidatePath("/inventory");
    return { ok: true, data: { id: poId, status: updated.status } };
  } catch (e) {
    return fail(e);
  }
}

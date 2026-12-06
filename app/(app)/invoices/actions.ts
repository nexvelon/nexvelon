"use server";
import { canSeeProjectCost } from "@/lib/permissions/project-attributed-cost";
import { requireModule } from "@/lib/permissions/module-access";
import type { Refusal } from "@/lib/permissions/refusal";
import { can } from "@/lib/permissions/resolve";

// INVOICE-1 — invoicing server actions. Reads are RLS-gated (authenticated
// SELECT). Mutations are financial-sensitive, so they require the existing
// `financials` edit permission (Admin + Accountant) — reused rather than a new
// isAdmin gate, since permissions.ts already models financials access.

import { revalidatePath } from "next/cache";
import { resolveFieldGates } from "@/lib/permissions/field-redaction";
import {
  listInvoices,
  getInvoiceById,
  listInvoicesForProject,
  listInvoicesForProduct,
  listBillableMaterialsForProject,
  createInvoiceForProject,
  addManualLine,
  addCostCenterLine,
  addMaterialLine,
  updateLine,
  unlinkLine,
  deleteLine,
  recomputeTotals,
  setTaxRate,
  setTaxExempt,
  setHoldbackRate,
  setDueDate,
  setNotes,
  setLineIdentifierFields,
  issueInvoice,
  setInvoiceStatus,
  listPaymentsForInvoice,
  recordPayment,
  deletePayment,
  type InvoiceListRow,
  type InvoiceDetail,
  type InvoiceMutationResult,
  type ManualLineInput,
  type MaterialLineInput,
  type LineUpdateInput,
  type BillableMaterialGroup,
  type PaymentResult,
} from "@/lib/api/invoices";
import { getCurrentProfile } from "@/lib/auth/profile";
import type {
  DbInvoice,
  DbInvoicePayment,
  DbInvoicePaymentMethod,
} from "@/lib/types/database";

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

// Financial-sensitive: only roles with `financials` edit (Admin, Accountant).
async function requireFinancials(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("financials", "edit"))) {
    return "You don't have permission to manage invoices.";
  }
  return null;
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export async function listInvoicesAction(): Promise<InvoiceListRow[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  return listInvoices();
}

export async function getInvoiceByIdAction(
  id: string
): Promise<InvoiceDetail | null | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  const invoice = await getInvoiceById(id);
  // Read through the session (SCOPE-1/2 apply): empty means missing OR not theirs.
  return invoice ?? { ok: false, error: "This invoice doesn't exist or isn't available to you." };
}

export async function listInvoicesForProjectAction(
  projectId: string
): Promise<InvoiceListRow[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  if (!projectId) return [];
  return listInvoicesForProject(projectId);
}

// MATERIALS-1 — invoices that bill a part (part detail's Invoices section).
export async function listInvoicesForProductAction(
  productId: string
): Promise<InvoiceListRow[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  if (!productId) return [];
  return listInvoicesForProduct(productId);
}

// MATERIALS-1 — a project's billable parts grouped by part × cost-center.
export async function listBillableMaterialsForProjectAction(
  projectId: string
): Promise<BillableMaterialGroup[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  if (!projectId) return [];
  const groups = await listBillableMaterialsForProject(projectId);
  // SEC-1 (INV-FIX-1) — these are inventory LOT costs. They went to every caller;
  // the builder never shows them, but they were in the payload. Redact to null
  // (never zeroed, §2.8) unless the caller may see inventory cost.
  // Cost-leak fix — this is stock on a project, so it is project cost too: it also
  // needs projects:viewCost (docs/COST_VISIBILITY_CROSS_MODULE.md §4).
  const { inventoryCost } = await resolveFieldGates();
  if (inventoryCost && (await canSeeProjectCost())) return groups;
  return groups.map((g) => ({
    ...g,
    unit_cost: null,
    total_cost: null,
    units: g.units.map((u) => ({ ...u, unit_cost: null })),
  }));
}

// ─── Create ────────────────────────────────────────────────────────────────

export async function createInvoiceForProjectAction(
  projectId: string,
  jobId?: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    // PROJ2-4c — jobId is optional; when omitted the invoice is stamped to the
    // project's Main Job. An explicit jobId is validated against the project.
    const invoice = await createInvoiceForProject(projectId, jobId);
    revalidatePath("/invoices");
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, data: { id: invoice.id } };
  } catch (e) {
    return fail(e);
  }
}

// ─── Line ops ────────────────────────────────────────────────────────────────

function revalidateInvoice(id: string) {
  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
}

export async function addManualLineAction(
  invoiceId: string,
  input?: ManualLineInput
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await addManualLine(invoiceId, input);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function addCostCenterLineAction(
  invoiceId: string,
  costCenterId: string,
  pct = 100
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await addCostCenterLine(invoiceId, costCenterId, pct);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function addMaterialLineAction(
  invoiceId: string,
  input: MaterialLineInput
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await addMaterialLine(invoiceId, input);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function setLineIdentifierFieldsAction(
  invoiceId: string,
  fields: string[]
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setLineIdentifierFields(invoiceId, fields);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function updateLineAction(
  invoiceId: string,
  lineId: string,
  patch: LineUpdateInput
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await updateLine(invoiceId, lineId, patch);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function unlinkLineAction(
  invoiceId: string,
  lineId: string
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await unlinkLine(invoiceId, lineId);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteLineAction(
  invoiceId: string,
  lineId: string
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await deleteLine(invoiceId, lineId);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

// ─── Header settings ─────────────────────────────────────────────────────────

export async function setTaxRateAction(
  invoiceId: string,
  taxRate: number
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setTaxRate(invoiceId, taxRate);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function setTaxExemptAction(
  invoiceId: string,
  exempt: boolean
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setTaxExempt(invoiceId, exempt);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function setHoldbackRateAction(
  invoiceId: string,
  holdbackRate: number
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setHoldbackRate(invoiceId, holdbackRate);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function setDueDateAction(
  invoiceId: string,
  dueDate: string | null
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setDueDate(invoiceId, dueDate);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function setNotesAction(
  invoiceId: string,
  notes: string
): Promise<ActionResult<InvoiceMutationResult>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const res = await setNotes(invoiceId, notes);
    revalidateInvoice(invoiceId);
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

// ─── Issue + status ──────────────────────────────────────────────────────────

export async function issueInvoiceAction(
  id: string
): Promise<ActionResult<DbInvoice>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const invoice = await issueInvoice(id);
    revalidateInvoice(id);
    return { ok: true, data: invoice };
  } catch (e) {
    return fail(e);
  }
}

// FIN-2 — 'paid' / 'partially_paid' are derived from the payments ledger; this
// flip only handles void and re-open (void → sent).
export async function setInvoiceStatusAction(
  id: string,
  status: "sent" | "void"
): Promise<ActionResult<DbInvoice>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const invoice = await setInvoiceStatus(id, status);
    revalidateInvoice(id);
    return { ok: true, data: invoice };
  } catch (e) {
    return fail(e);
  }
}

// ─── Payments (FIN-2) ────────────────────────────────────────────────────────

export async function listInvoicePaymentsAction(
  invoiceId: string
): Promise<DbInvoicePayment[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("financials"); if (__gate) return __gate; }
  if (!invoiceId) return [];
  return listPaymentsForInvoice(invoiceId);
}

export interface RecordPaymentActionInput {
  invoiceId: string;
  amount: number;
  method: DbInvoicePaymentMethod;
  paidAt: string;
  reference?: string | null;
  notes?: string | null;
}

export async function recordInvoicePaymentAction(
  input: RecordPaymentActionInput
): Promise<ActionResult<PaymentResult>> {
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "edit"))) {
      return { ok: false, error: "You don't have permission to record payments." };
    }
    const res = await recordPayment({ ...input, actorId: me.id });
    revalidateInvoice(input.invoiceId);
    revalidatePath("/financials");
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteInvoicePaymentAction(
  paymentId: string,
  invoiceId: string
): Promise<ActionResult<PaymentResult>> {
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "edit"))) {
      return { ok: false, error: "You don't have permission to remove payments." };
    }
    const res = await deletePayment(paymentId);
    if (invoiceId) revalidateInvoice(invoiceId);
    revalidatePath("/financials");
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

// Keep recomputeTotals reachable for any future server flow that mutates lines
// outside these actions (e.g. a bulk import). Currently unused by the UI.
export async function recomputeTotalsAction(
  invoiceId: string
): Promise<ActionResult<DbInvoice>> {
  try {
    const denied = await requireFinancials();
    if (denied) return { ok: false, error: denied };
    const invoice = await recomputeTotals(invoiceId);
    revalidateInvoice(invoiceId);
    return { ok: true, data: invoice };
  } catch (e) {
    return fail(e);
  }
}

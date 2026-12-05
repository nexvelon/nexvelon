"use server";
import { requireModule } from "@/lib/permissions/module-access";
import { can } from "@/lib/permissions/resolve";

// RECUR-1 — service-contract server actions. Gating (reuses existing keys — no new
// permission dimension): READS require clients:view (contracts are client/site
// commercial records), MUTATIONS require financials:edit (they produce invoices —
// the same authority that gates the invoice module). MRR + pending drafts are
// financial views → financials:view.

import { revalidatePath } from "next/cache";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import {
  listServiceContracts,
  listServiceContractsForClient,
  listServiceContractsForSite,
  getServiceContract,
  createServiceContract,
  updateServiceContract,
  setServiceContractStatus,
  getRecurringRevenue,
  listPendingContractDrafts,
  type ServiceContractRow,
  type ServiceContractDetail,
  type ServiceContractInput,
  type RecurringRevenue,
  type PendingContractDraft,
} from "@/lib/api/service-contracts";
import { generateDueContractInvoices, type GenerateResult } from "@/lib/recurring/generate";
import { issueInvoice } from "@/lib/api/invoices";
import { logActivity, computeChanges } from "@/lib/api/activity-log";
import { getCurrentProfile } from "@/lib/auth/profile";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getContractConversionState,
  convertQuoteToContract,
  ContractConversionError,
  type ContractConversionState,
  type ConversionDecisions,
} from "@/lib/api/contract-conversion";
import {
  listLateFeesForContract,
  listProposedLateFees,
  approveLateFee,
  waiveLateFee,
  previewCancellation,
  cancelContractWithCredits,
  listCreditsForContract,
  type LateFeeRow,
  type CancellationPreview,
  type CancellationResult,
} from "@/lib/api/contract-adjustments";
import { validateLateFeeTerms } from "@/lib/recurring/late-fees";
import type { DbServiceContractCredit } from "@/lib/types/database";

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

async function requireContractsView(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("clients", "view"))) {
    return "You don't have permission to view service contracts.";
  }
  return null;
}

async function requireContractsManage(): Promise<
  { ok: true; actorId: string } | { ok: false; error: string }
> {
  const me = await getCurrentProfile();
  if (!me || !(await can("financials", "edit"))) {
    return { ok: false, error: "You don't have permission to manage service contracts." };
  }
  return { ok: true, actorId: me.id };
}

function validate(input: ServiceContractInput): string | null {
  if (!input.name?.trim()) return "A contract name is required.";
  if (!input.opco?.trim()) return "An operating company (opco) is required.";
  if (!input.clientId) return "A client is required.";
  if (!input.startDate) return "A start date is required.";
  if (input.cadence === "custom" && (!input.customIntervalDays || input.customIntervalDays <= 0)) {
    return "A custom cadence needs an interval of 1 or more days.";
  }
  if (!input.lines || input.lines.length === 0) return "Add at least one pricing line.";
  for (const l of input.lines) {
    if (!l.description?.trim()) return "Every pricing line needs a description.";
    if (!Number.isFinite(l.amount) || l.amount < 0) return "Every line needs a valid amount.";
  }
  // RECUR-2 — payment + late-fee terms.
  if (
    input.paymentTermsDays !== undefined &&
    input.paymentTermsDays !== null &&
    (!Number.isInteger(input.paymentTermsDays) || input.paymentTermsDays < 0)
  ) {
    return "Payment terms must be a whole number of days (or blank for no due date).";
  }
  const lateFeeError = validateLateFeeTerms(input.lateFee);
  if (lateFeeError) return lateFeeError;
  if (input.lateFee && input.lateFee.mode !== "none" && (input.paymentTermsDays ?? null) === null) {
    return "A late fee needs payment terms — without a due date an invoice can never be late.";
  }
  return null;
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export async function listContractsAction(): Promise<ActionResult<ServiceContractRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await listServiceContracts() };
  } catch (e) {
    return fail(e);
  }
}

export async function listContractsForClientAction(
  clientId: string
): Promise<ActionResult<ServiceContractRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    if (!clientId) return { ok: true, data: [] };
    return { ok: true, data: await listServiceContractsForClient(clientId) };
  } catch (e) {
    return fail(e);
  }
}

export async function listContractsForSiteAction(
  siteId: string
): Promise<ActionResult<ServiceContractRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    if (!siteId) return { ok: true, data: [] };
    return { ok: true, data: await listServiceContractsForSite(siteId) };
  } catch (e) {
    return fail(e);
  }
}

export async function getContractAction(
  id: string
): Promise<ActionResult<ServiceContractDetail | null>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await getServiceContract(id) };
  } catch (e) {
    return fail(e);
  }
}

export async function getRecurringRevenueAction(): Promise<ActionResult<RecurringRevenue>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "view"))) {
      return { ok: false, error: "You don't have permission to view recurring revenue." };
    }
    return { ok: true, data: await getRecurringRevenue() };
  } catch (e) {
    return fail(e);
  }
}

export async function listPendingDraftsAction(): Promise<ActionResult<PendingContractDraft[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "view"))) {
      return { ok: false, error: "You don't have permission to view pending invoices." };
    }
    return { ok: true, data: await listPendingContractDrafts() };
  } catch (e) {
    return fail(e);
  }
}

// SOLD-BY-1 — the people a contract can be "sold by": every active user (a portal
// client login is not staff). The form defaults to whoever is entering it.
export async function listSellerOptionsAction(): Promise<
  ActionResult<{ id: string; label: string; roleLabel: string }[]>
> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, first_name, last_name, email, role, status")
      .eq("status", "Active")
      .neq("role", "ClientPortal");
    if (error) return { ok: false, error: "Couldn't load the list of people." };
    return {
      ok: true,
      data: (data ?? [])
        .map((p) => ({
          id: p.id as string,
          label:
            (p.display_name as string | null) ||
            [p.first_name, p.last_name].filter(Boolean).join(" ") ||
            (p.email as string | null) ||
            "Unnamed user",
          roleLabel: ROLE_LABELS[p.role as Role] ?? String(p.role),
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  } catch (e) {
    return fail(e);
  }
}

// ─── Mutations ───────────────────────────────────────────────────────────────

export async function createContractAction(
  input: ServiceContractInput
): Promise<ActionResult<{ id: string; visibleToMe: boolean }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const invalid = validate(input);
    if (invalid) return { ok: false, error: invalid };
    // SOLD-BY-1 — the seller is chosen on the form (it defaults to whoever is entering
    // it, but is never assumed here: that assumption is the bug being fixed).
    if (!input.soldBy) return { ok: false, error: "Choose who sold this contract." };
    const { id, contract } = await createServiceContract(input);
    await logActivity("service_contract", id, "create", {}, {
      entityLabel: input.name,
      parentType: "client",
      parentId: input.clientId,
    });
    revalidatePath("/contracts");
    revalidatePath(`/clients/${input.clientId}`);
    // The person entering a contract sold by someone else doesn't see it afterwards.
    return { ok: true, data: { id, visibleToMe: contract !== null } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateContractAction(
  id: string,
  input: ServiceContractInput
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const invalid = validate(input);
    if (invalid) return { ok: false, error: invalid };
    const before = await getServiceContract(id);
    if (!before) return { ok: false, error: "Contract not found." };
    // SOLD-BY-1 — moving a sale moves money and visibility: Admin only (the database
    // refuses anyone else too). Unchanged → not sent at all.
    const soldByChanged = input.soldBy !== undefined && input.soldBy !== before.contract.sold_by;
    if (soldByChanged) {
      const me = await getCurrentProfile();
      if (me?.role !== "Admin") return { ok: false, error: "Only an Admin can change who sold a contract." };
      if (!input.soldBy) return { ok: false, error: "Choose who sold this contract." };
    }
    const row = await updateServiceContract(id, { ...input, soldBy: soldByChanged ? input.soldBy : undefined }, gate.actorId);
    // Diff header fields only (lines are replaced wholesale; the value change is
    // captured as a marker, never a raw dump).
    const changes = computeChanges(
      {
        name: before.contract.name,
        cadence: before.contract.cadence,
        billing_mode: before.contract.billing_mode,
        billing_timing: before.contract.billing_timing,
        start_date: before.contract.start_date,
        end_date: before.contract.end_date,
      } as Record<string, unknown>,
      {
        name: input.name,
        cadence: input.cadence,
        billing_mode: input.billingMode,
        billing_timing: input.billingTiming,
        start_date: input.startDate,
        end_date: input.endDate ?? null,
      } as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("service_contract", id, "update", changes, {
        entityLabel: row.name,
        parentType: "client",
        parentId: row.client_id,
      });
    }
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${id}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function setContractStatusAction(
  id: string,
  status: "draft" | "active" | "suspended" | "cancelled" | "expired"
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    // RECUR-2 — cancelling goes through cancelContractAction, which records the
    // last day of service and works out any credit owed. A bare status flip would
    // silently keep money for days never served.
    if (status === "cancelled") {
      return {
        ok: false,
        error: "Use “Cancel contract” — it records the last day of service and works out any credit owed.",
      };
    }
    const before = await getServiceContract(id);
    if (!before) return { ok: false, error: "Contract not found." };
    const row = await setServiceContractStatus(id, status, gate.actorId);
    await logActivity(
      "service_contract",
      id,
      "update",
      { status: { from: before.contract.status, to: status } },
      { entityLabel: row.name, parentType: "client", parentId: row.client_id }
    );
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${id}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

/** Operator "generate now" — bills every currently-due period for ONE contract
 *  (any billing mode, including manual). Idempotent; safe to click twice. */
export async function generateNowAction(
  contractId: string
): Promise<ActionResult<GenerateResult>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const supabase = (await createSupabaseServerClient()) as unknown as SupabaseClient;
    const result = await generateDueContractInvoices(supabase, {
      contractId,
      includeManual: true,
      actorId: gate.actorId,
    });
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath("/invoices");
    return { ok: true, data: result };
  } catch (e) {
    return fail(e);
  }
}

/** Issue a draft invoice generated by a draft_for_approval contract. */
export async function issueContractDraftAction(
  invoiceId: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const inv = await issueInvoice(invoiceId);
    revalidatePath("/contracts");
    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    return { ok: true, data: { id: inv.id } };
  } catch (e) {
    return fail(e);
  }
}

// ─── RECUR-2 — quote → contract conversion ───────────────────────────────────

async function conversionPerms() {
  const [canConvert, canManageContracts] = await Promise.all([
    can("quotes", "convert"),
    can("financials", "edit"),
  ]);
  return { canConvert, canManageContracts };
}

/** Everything the "Convert to service contract" dialog shows — including every
 *  reason it can't run yet (§2.8: the action is explained, never hidden). */
export async function getQuoteContractConversionAction(
  quoteId: string
): Promise<ActionResult<ContractConversionState>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    const state = await getContractConversionState(quoteId, await conversionPerms());
    if (!state) return { ok: false, error: "Quote not found." };
    return { ok: true, data: state };
  } catch (e) {
    return fail(e);
  }
}

export async function convertQuoteToContractAction(
  quoteId: string,
  decisions: ConversionDecisions
): Promise<ActionResult<{ contractId: string; oneTimeInvoiceId: string | null; warnings: string[] }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You need to be signed in." };
    const perms = await conversionPerms();
    const composed = [me.first_name, me.last_name].filter(Boolean).join(" ").trim();
    const actorName = me.display_name?.trim() || composed || me.email || null;
    const res = await convertQuoteToContract(quoteId, decisions, { id: me.id, name: actorName }, perms);
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${res.contract.id}`);
    revalidatePath("/quotes");
    revalidatePath(`/quotes/${quoteId}`);
    revalidatePath(`/clients/${res.contract.client_id}`);
    if (res.oneTimeInvoiceId) revalidatePath("/invoices");
    return {
      ok: true,
      data: { contractId: res.contract.id, oneTimeInvoiceId: res.oneTimeInvoiceId, warnings: res.warnings },
    };
  } catch (e) {
    if (e instanceof ContractConversionError) return { ok: false, error: e.message };
    return fail(e);
  }
}

// ─── RECUR-2 — late fees ─────────────────────────────────────────────────────

export async function listContractLateFeesAction(
  contractId: string
): Promise<ActionResult<LateFeeRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "view"))) {
      return { ok: false, error: "You don't have permission to view late fees." };
    }
    return { ok: true, data: await listLateFeesForContract(contractId) };
  } catch (e) {
    return fail(e);
  }
}

export async function listProposedLateFeesAction(): Promise<ActionResult<LateFeeRow[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const me = await getCurrentProfile();
    if (!me || !(await can("financials", "view"))) {
      return { ok: false, error: "You don't have permission to view late fees." };
    }
    return { ok: true, data: await listProposedLateFees() };
  } catch (e) {
    return fail(e);
  }
}

export async function approveLateFeeAction(
  feeId: string
): Promise<ActionResult<{ invoiceId: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const res = await approveLateFee(feeId, gate.actorId);
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${res.fee.contract_id}`);
    revalidatePath("/invoices");
    return { ok: true, data: { invoiceId: res.invoiceId } };
  } catch (e) {
    return fail(e);
  }
}

export async function waiveLateFeeAction(
  feeId: string,
  reason: string
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const fee = await waiveLateFee(feeId, reason, gate.actorId);
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${fee.contract_id}`);
    return { ok: true, data: { id: fee.id } };
  } catch (e) {
    return fail(e);
  }
}

// ─── RECUR-2 — cancellation credits ──────────────────────────────────────────

export async function previewCancellationAction(
  contractId: string,
  effectiveDate: string
): Promise<ActionResult<CancellationPreview>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    return { ok: true, data: await previewCancellation(contractId, effectiveDate) };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelContractAction(
  contractId: string,
  effectiveDate: string
): Promise<ActionResult<CancellationResult>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const gate = await requireContractsManage();
    if (!gate.ok) return gate;
    const res = await cancelContractWithCredits(contractId, effectiveDate, gate.actorId);
    revalidatePath("/contracts");
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath("/invoices");
    return { ok: true, data: res };
  } catch (e) {
    return fail(e);
  }
}

export async function listContractCreditsAction(
  contractId: string
): Promise<ActionResult<DbServiceContractCredit[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const denied = await requireContractsView();
    if (denied) return { ok: false, error: denied };
    return { ok: true, data: await listCreditsForContract(contractId) };
  } catch (e) {
    return fail(e);
  }
}

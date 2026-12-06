"use server";
import { can } from "@/lib/permissions/resolve";

// SUB-1 — subcontractors server actions. Mirrors app/(app)/vendors/actions.ts:
// uniform ActionResult, a require<resource> gate, empty-diff no-op on update.
// Mutations gate on hasPermission(role, "subcontractors", create|edit|delete);
// reads on "subcontractors","view".
//
// NOTE(audit): no activity logging — activity_log's entity_type CHECK doesn't
// include 'subcontractor' and widening it is out of SUB-1 scope. See
// lib/api/subcontractors.ts. Same honest gap FIN-2 flagged for invoices.

import { revalidatePath } from "next/cache";
import {
  listSubcontractors,
  listSubcontractorTrades,
  getSubcontractorById,
  createSubcontractor,
  updateSubcontractor,
  deleteSubcontractor,
  linkVendor,
  type SubcontractorListRow,
  type SubcontractorDetail,
  type SubcontractorFilters,
} from "@/lib/api/subcontractors";
import { getVendors } from "@/lib/api/vendors";
import {
  listComplianceDocs,
  getComplianceSummary,
  getComplianceSummariesForSubs,
  getComplianceRisk,
  createComplianceDoc,
  updateComplianceDoc,
  deleteComplianceDoc,
  getComplianceDocById,
  type ComplianceDocRow,
  type ComplianceRisk,
  type CreateComplianceDocInput,
} from "@/lib/api/subcontractor-compliance";
import { deleteAttachment } from "@/app/(app)/attachments/actions";
import { logActivity, computeChanges } from "@/lib/api/activity-log";
import {
  listAgreements,
  getAgreementById,
  createAgreement,
  updateAgreement,
  issueAgreement,
  setAgreementStatus,
  getAgreementPdfUrl,
  jobLabel,
  type AgreementListRow,
  type AgreementFilters,
  type CreateAgreementInput,
  type UpdateAgreementPatch,
} from "@/lib/api/sub-agreements";
import { listProjects, listJobsForProject } from "@/lib/api/projects";
import { canIssueWorkOrder, type EligibilityResult } from "@/lib/subcontractors/eligibility";
import type { ComplianceSummary } from "@/lib/subcontractors/compliance-status";
import { businessDateISO } from "@/lib/format";
import { getCurrentProfile } from "@/lib/auth/profile";
import type { Action } from "@/lib/permissions";
import type {
  DbSubAgreementStatus,
  DbSubcontractor,
  DbSubcontractorComplianceDoc,
  DbSubcontractorComplianceDocUpdate,
  DbSubcontractorInsert,
  DbSubcontractorUpdate,
} from "@/lib/types/database";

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

async function require(
  action: Action
): Promise<
  { ok: true; actorId: string } | { ok: false; error: string }
> {
  const me = await getCurrentProfile();
  if (!me) return { ok: false, error: "You're not signed in." };
  if (!(await can("subcontractors", action))) {
    return {
      ok: false,
      error: "You don't have permission to manage subcontractors.",
    };
  }
  return { ok: true, actorId: me.id };
}

function validate(
  payload: DbSubcontractorInsert | DbSubcontractorUpdate
): { ok: false; error: string } | null {
  if ("name" in payload && (payload.name ?? "").trim() === "") {
    return { ok: false, error: "Subcontractor name is required." };
  }
  if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
    return { ok: false, error: "That email address doesn't look valid." };
  }
  if (
    payload.default_labour_rate != null &&
    Number(payload.default_labour_rate) < 0
  ) {
    return { ok: false, error: "Default labour rate can't be negative." };
  }
  return null;
}

// PERM-GRANULAR-1 Step 2.4 — a subcontractor's default labour rate had no switch of its
// own: anyone who could see subcontractors saw it, and anyone who could create / edit
// one could change it. Seeing it is now subcontractors:viewCost; changing it is
// subcontractors:editCost (+viewCost). Migration 0157 grants them to exactly the roles
// that could see / change it before, so nothing changes until Jay turns one off.
// Without viewCost the rate is null on the wire (never 0, §2.8); without editCost a
// save keeps the stored rate.
async function subRateGates(): Promise<{ canSeeRate: boolean; canEditRate: boolean }> {
  const [view, edit] = await Promise.all([can("subcontractors", "viewCost"), can("subcontractors", "editCost")]);
  return { canSeeRate: view, canEditRate: view && edit };
}
function hideRate<T extends { default_labour_rate?: number | null }>(row: T): T {
  return { ...row, default_labour_rate: null };
}

// ─── Reads (view) ────────────────────────────────────────────────────────────

export async function listSubcontractorsAction(
  filters: SubcontractorFilters = {}
): Promise<ActionResult<{ rows: SubcontractorListRow[]; trades: string[] }>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const [rows, trades, { canSeeRate }] = await Promise.all([
      listSubcontractors(filters),
      listSubcontractorTrades(),
      subRateGates(),
    ]);
    return { ok: true, data: { rows: canSeeRate ? rows : rows.map(hideRate), trades } };
  } catch (e) {
    return fail(e);
  }
}

export async function getSubcontractorAction(
  id: string
): Promise<ActionResult<SubcontractorDetail | null>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    if (!id) return { ok: false, error: "No subcontractor specified." };
    const [sub, { canSeeRate }] = await Promise.all([getSubcontractorById(id), subRateGates()]);
    return { ok: true, data: sub && !canSeeRate ? hideRate(sub) : sub };
  } catch (e) {
    return fail(e);
  }
}

/** Vendors for the "link vendor" picker. view-tier — just names. */
export async function listVendorOptionsAction(): Promise<
  ActionResult<{ id: string; name: string }[]>
> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const vendors = await getVendors();
    return {
      ok: true,
      data: vendors.map((v) => ({ id: v.id, name: v.name })),
    };
  } catch (e) {
    return fail(e);
  }
}

// ─── Mutations ───────────────────────────────────────────────────────────────

export async function createSubcontractorAction(
  payload: DbSubcontractorInsert
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("create");
    if (!gate.ok) return gate;
    const invalid = validate(payload);
    if (invalid) return invalid;
    const { canEditRate } = await subRateGates();
    const row = await createSubcontractor(
      canEditRate ? payload : { ...payload, default_labour_rate: null },
      gate.actorId
    );
    // AUD-2B — top-level entity; its own timeline (no parent rollup).
    await logActivity("subcontractor", row.id, "create", {}, {
      entityLabel: row.name,
    });
    revalidatePath("/subcontractors");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateSubcontractorAction(
  id: string,
  patch: DbSubcontractorUpdate
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const invalid = validate(patch);
    if (invalid) return invalid;

    const before = await getSubcontractorById(id);
    if (!before) return { ok: false, error: "Subcontractor not found." };

    // Restore-on-save: without subcontractors:editCost the stored rate is kept (the
    // redacted form sends null).
    const { canEditRate } = await subRateGates();
    if (!canEditRate && "default_labour_rate" in patch) {
      patch = { ...patch };
      delete patch.default_labour_rate;
    }

    // Empty-diff no-op (§2.8): skip the write when nothing actually changed.
    const changed = Object.entries(patch).some(([k, v]) => {
      const cur = (before as unknown as Record<string, unknown>)[k];
      return v !== undefined && JSON.stringify(v) !== JSON.stringify(cur);
    });
    if (!changed) {
      return { ok: true, data: { id } };
    }

    const row = await updateSubcontractor(id, patch, gate.actorId);
    // AUD-2B — field-level diff on the subcontractor's own timeline.
    const changes = computeChanges(
      before as unknown as Record<string, unknown>,
      patch as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("subcontractor", id, "update", changes, {
        entityLabel: row.name,
      });
    }
    revalidatePath("/subcontractors");
    revalidatePath(`/subcontractors/${id}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteSubcontractorAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("delete");
    if (!gate.ok) return gate;
    // AUD-2B — capture the name before delete for a readable "removed" row.
    const before = await getSubcontractorById(id);
    const removed = await deleteSubcontractor(id);
    if (!removed) return { ok: false, error: "Subcontractor not found." };
    await logActivity("subcontractor", id, "delete", {}, {
      entityLabel: before?.name ?? null,
    });
    revalidatePath("/subcontractors");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

export async function linkVendorAction(
  id: string,
  vendorId: string | null
): Promise<ActionResult<DbSubcontractor>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const row = await linkVendor(id, vendorId, gate.actorId);
    revalidatePath("/subcontractors");
    revalidatePath(`/subcontractors/${id}`);
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

// ─── Compliance documents (SUB-2) ────────────────────────────────────────────
// Reads at subcontractors:view; mutations at subcontractors:edit — same gates
// as the entity itself. The uploaded FILE gates independently via the
// attachments signed-URL flow (entity_type='subcontractor_doc' → subcontractors
// in ENTITY_RESOURCE), so upload/download/delete of the blob check the same
// resource.

export async function listComplianceDocsAction(
  subcontractorId: string
): Promise<ActionResult<{ docs: ComplianceDocRow[]; summary: ComplianceSummary }>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    if (!subcontractorId) return { ok: false, error: "No subcontractor specified." };
    const [docs, summary] = await Promise.all([
      listComplianceDocs(subcontractorId),
      getComplianceSummary(subcontractorId),
    ]);
    return { ok: true, data: { docs, summary } };
  } catch (e) {
    return fail(e);
  }
}

export async function createComplianceDocAction(
  input: Omit<CreateComplianceDocInput, "actorId">
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const row = await createComplianceDoc({ ...input, actorId: gate.actorId });
    // AUD-2B — roll up to the subcontractor ("added a compliance document — WSIB").
    await logActivity("subcontractor_compliance", row.id, "create", {}, {
      parentType: "subcontractor",
      parentId: input.subcontractorId,
      entityLabel: row.title || row.doc_type,
    });
    revalidatePath(`/subcontractors/${input.subcontractorId}`);
    revalidatePath("/subcontractors");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateComplianceDocAction(
  id: string,
  subcontractorId: string,
  patch: DbSubcontractorComplianceDocUpdate
): Promise<ActionResult<DbSubcontractorComplianceDoc>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const before = await getComplianceDocById(id);
    const row = await updateComplianceDoc(id, patch, gate.actorId);
    // AUD-2B — field-level diff rolled up to the subcontractor.
    const changes = before
      ? computeChanges(
          before as unknown as Record<string, unknown>,
          patch as Record<string, unknown>
        )
      : {};
    if (Object.keys(changes).length > 0) {
      await logActivity("subcontractor_compliance", id, "update", changes, {
        parentType: "subcontractor",
        parentId: subcontractorId,
        entityLabel: row.title || row.doc_type,
      });
    }
    revalidatePath(`/subcontractors/${subcontractorId}`);
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteComplianceDocAction(
  id: string,
  subcontractorId: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const { removed, attachmentId, docType, title } = await deleteComplianceDoc(id);
    if (!removed) return { ok: false, error: "Document not found." };
    // AUD-2B — readable "removed a compliance document — <label>", rolled up.
    await logActivity("subcontractor_compliance", id, "delete", {}, {
      parentType: "subcontractor",
      parentId: subcontractorId,
      entityLabel: title || docType,
    });
    // Remove the uploaded file too (row + storage object) via the shared path —
    // no orphaned blobs. Best-effort: a failed cleanup never blocks the delete.
    if (attachmentId) {
      const res = await deleteAttachment(attachmentId);
      if (!res.ok) {
        console.error(
          `[sub-compliance] doc ${id} deleted but attachment ${attachmentId} cleanup failed: ${res.error}`
        );
      }
    }
    revalidatePath(`/subcontractors/${subcontractorId}`);
    revalidatePath("/subcontractors");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * SUB-3 — the compliance at-risk worklist (active subs with expired, missing,
 * or expiring-soon required docs). One call for the whole panel + the nav badge.
 */
export async function getComplianceRiskAction(): Promise<ActionResult<ComplianceRisk>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const risk = await getComplianceRisk();
    return { ok: true, data: risk };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Compliance summaries for a set of subcontractors, for the roster's
 * at-a-glance column. Returned as a plain record (Maps don't cross the action
 * boundary). One query for all ids.
 */
export async function getRosterComplianceAction(
  subIds: string[]
): Promise<ActionResult<Record<string, ComplianceSummary>>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const map = await getComplianceSummariesForSubs(subIds);
    return { ok: true, data: Object.fromEntries(map) };
  } catch (e) {
    return fail(e);
  }
}

// ─── Work orders / agreements (SUB-5) ────────────────────────────────────────
// Reads at subcontractors:view; create/update/issue/status at subcontractors:
// edit. The compliance hard-block is enforced in the API (issueAgreement) — the
// eligibility action below only powers the UI's disable-and-explain.

export async function listAgreementsAction(
  filters: AgreementFilters = {}
): Promise<ActionResult<AgreementListRow[]>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    return { ok: true, data: await listAgreements(filters) };
  } catch (e) {
    return fail(e);
  }
}

export async function getAgreementByIdAction(
  id: string
): Promise<ActionResult<AgreementListRow | null>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    return { ok: true, data: await getAgreementById(id) };
  } catch (e) {
    return fail(e);
  }
}

export async function createAgreementAction(
  input: Omit<CreateAgreementInput, "actorId">
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const row = await createAgreement({ ...input, actorId: gate.actorId });
    revalidatePath(`/subcontractors/${input.subcontractorId}`);
    if (input.projectId) revalidatePath(`/projects/${input.projectId}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateAgreementAction(
  id: string,
  subcontractorId: string,
  patch: UpdateAgreementPatch
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const row = await updateAgreement(id, patch, gate.actorId);
    revalidatePath(`/subcontractors/${subcontractorId}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Issue a work order. The API enforces the compliance hard-block server-side;
 * when it blocks, we surface the human-readable reasons so the UI can show them.
 */
export async function issueAgreementAction(
  id: string,
  subcontractorId: string,
  sendEmail: boolean
): Promise<
  | { ok: true; data: { id: string }; warning?: string }
  | { ok: false; error: string; reasons?: string[] }
> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const res = await issueAgreement({ id, sendEmail, actorId: gate.actorId });
    if (!res.ok) {
      return "reasons" in res
        ? { ok: false, error: "compliance_block", reasons: res.reasons }
        : { ok: false, error: res.error };
    }
    revalidatePath(`/subcontractors/${subcontractorId}`);
    return { ok: true, data: { id: res.agreement.id }, warning: res.warning };
  } catch (e) {
    return fail(e);
  }
}

export async function setAgreementStatusAction(
  id: string,
  subcontractorId: string,
  status: DbSubAgreementStatus
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await require("edit");
    if (!gate.ok) return gate;
    const row = await setAgreementStatus({ id, status, actorId: gate.actorId });
    revalidatePath(`/subcontractors/${subcontractorId}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function getAgreementPdfUrlAction(
  id: string
): Promise<ActionResult<{ url: string | null }>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    return { ok: true, data: { url: await getAgreementPdfUrl(id) } };
  } catch (e) {
    return fail(e);
  }
}

/** Projects for the work-order create dialog's project picker. */
export async function listWorkOrderProjectOptionsAction(): Promise<
  ActionResult<{ id: string; number: string | null; title: string | null }[]>
> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const projects = await listProjects();
    return {
      ok: true,
      data: projects.map((p) => ({
        id: p.id,
        number: p.project_number ?? null,
        title: p.title ?? null,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

/** Jobs for a project, for the work-order dialog's cascading job picker. */
export async function listWorkOrderJobOptionsAction(
  projectId: string
): Promise<ActionResult<{ id: string; label: string }[]>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    if (!projectId) return { ok: true, data: [] };
    const jobs = await listJobsForProject(projectId);
    return {
      ok: true,
      data: jobs.map((j) => ({
        id: j.id,
        label: jobLabel(j) ?? j.title,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

/**
 * The work-order eligibility verdict for a subcontractor — powers the UI's
 * disable-and-explain on the Issue button. The REAL gate is issueAgreement
 * (server-side); this is convenience only.
 */
export async function getWorkOrderEligibilityAction(
  subcontractorId: string
): Promise<ActionResult<EligibilityResult>> {
  try {
    const gate = await require("view");
    if (!gate.ok) return gate;
    const sub = await getSubcontractorById(subcontractorId);
    if (!sub) return { ok: false, error: "Subcontractor not found." };
    const docs = await listComplianceDocs(subcontractorId);
    const verdict = canIssueWorkOrder(
      { status: sub.status },
      docs.map((d) => ({ doc_type: d.doc_type, expiry_date: d.expiry_date })),
      businessDateISO()
    );
    return { ok: true, data: verdict };
  } catch (e) {
    return fail(e);
  }
}

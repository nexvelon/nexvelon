"use server";
import { requireModule } from "@/lib/permissions/module-access";
import { can } from "@/lib/permissions/resolve";
import { projectCostGates } from "@/lib/permissions/project-cost";

// JC-1 — labour server actions for the project detail view. Reads are
// RLS-gated (authenticated SELECT). Writes are financial-sensitive, so they
// require the existing `financials` edit permission (Admin + Accountant) —
// mirroring invoices/actions.ts rather than minting a new gate.

import { revalidatePath } from "next/cache";
import {
  listLabourEntriesForProject,
  sumLabourCostByCostCenter,
  addLabourEntry,
  updateLabourEntry,
  deleteLabourEntry,
  type LabourEntryView,
} from "@/lib/api/labour";
import { listTechs } from "@/lib/api/techs";
import { getCurrentProfile } from "@/lib/auth/profile";
import type { DbTech } from "@/lib/types/database";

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

// PERM-GRANULAR-1 1d — labour entries are project cost: writing one needs
// projects:editCost (and viewCost). Was financials:edit. The database refuses the
// write otherwise.
async function requireFinancials(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await projectCostGates()).canEditCost) {
    return "You don't have permission to edit labour.";
  }
  return null;
}

// PROJ2-3 — read gate for the labour LIST/read actions (previously open).
// Mutations keep the stricter requireFinancials; this only floors the reads at
// projects:view (every project-facing role has it, so no current viewer loses
// access — it just formalizes the boundary).
async function requireProjectsView(): Promise<string | null> {
  const me = await getCurrentProfile();
  if (!me || !(await can("projects", "view"))) {
    return "You don't have permission to view projects.";
  }
  return null;
}

export interface ProjectLabour {
  entries: Record<string, LabourEntryView[]>;
  /** null without projects:viewCost — not {} (which a view would show as $0). */
  totals: Record<string, number> | null;
  canSeeCost: boolean;
  canEditCost: boolean;
}

/** Entries (grouped by cost center) + per-cost-center totals in one round. */
export async function listLabourForProjectAction(
  projectId: string
): Promise<ActionResult<ProjectLabour>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("projects"); if (__gate) return __gate; }
  try {
    const denied = await requireProjectsView();
    if (denied) return { ok: false, error: denied };
    const [entries, totals, gates] = await Promise.all([
      listLabourEntriesForProject(projectId),
      sumLabourCostByCostCenter(projectId),
      projectCostGates(),
    ]);
    return {
      ok: true,
      data: { entries, totals: gates.canSeeCost ? totals : null, ...gates },
    };
  } catch (e) {
    return fail(e);
  }
}

/** Active techs only, for the Add Labour Select. */
export async function listActiveTechsAction(): Promise<ActionResult<DbTech[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("projects"); if (__gate) return __gate; }
  try {
    const denied = await requireProjectsView();
    if (denied) return { ok: false, error: denied };
    const all = await listTechs();
    return { ok: true, data: all.filter((t) => t.is_active) };
  } catch (e) {
    return fail(e);
  }
}

export async function addLabourEntryAction(
  projectId: string,
  input: {
    cost_center_id: string;
    tech_id?: string;
    hours: number;
    cost_rate?: number;
    worked_on?: string;
    note?: string | null;
  }
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("projects"); if (__gate) return __gate; }
  try {
    const gate = await requireFinancials();
    if (gate) return { ok: false, error: gate };
    const row = await addLabourEntry(input);
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateLabourEntryAction(
  projectId: string,
  id: string,
  patch: {
    tech_id?: string | null;
    tech_name?: string;
    hours?: number;
    cost_rate?: number;
    worked_on?: string;
    note?: string | null;
  }
): Promise<ActionResult<{ id: string }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("projects"); if (__gate) return __gate; }
  try {
    const gate = await requireFinancials();
    if (gate) return { ok: false, error: gate };
    const row = await updateLabourEntry(id, patch);
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteLabourEntryAction(
  projectId: string,
  id: string
): Promise<ActionResult<{ deleted: boolean }>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("projects"); if (__gate) return __gate; }
  try {
    const gate = await requireFinancials();
    if (gate) return { ok: false, error: gate };
    const deleted = await deleteLabourEntry(id);
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, data: { deleted } };
  } catch (e) {
    return fail(e);
  }
}

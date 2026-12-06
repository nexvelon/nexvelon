import "server-only";

// Cost-leak fix (docs/COST_VISIBILITY_CROSS_MODULE.md §4) — one rule, applied everywhere:
//
//   A figure about a project needs projects:viewCost, whichever screen, report or export
//   shows it. Module cost switches (inventory:viewCost, financials:view, …) cover
//   catalogue-level and company-level figures only.
//
// So a cost figure tied to a project or job (a PO tagged to one, a lot sitting on one,
// a bill attributed to one, billable materials per project) needs BOTH the module switch
// AND projects:viewCost. Redaction is null (never 0), and the record itself stays
// visible: Warehouse still receives a project PO and still sees which job a lot is on,
// just not what it cost.

import { can } from "@/lib/permissions/resolve";

export interface ProjectAttributedGates {
  /** The module's own cost switch (e.g. inventory:viewCost). */
  moduleCost: boolean;
  /** projects:viewCost. */
  projectCost: boolean;
}

/** Resolve projects:viewCost once (deny > grant > role; Admin always). Fails closed. */
export async function canSeeProjectCost(): Promise<boolean> {
  try {
    return await can("projects", "viewCost");
  } catch {
    return false;
  }
}

/** Both switches: the module's cost switch and projects:viewCost. Fails closed. */
export async function projectAttributedGates(
  moduleCost: Promise<boolean> | boolean
): Promise<ProjectAttributedGates> {
  try {
    const [m, p] = await Promise.all([moduleCost, canSeeProjectCost()]);
    return { moduleCost: !!m, projectCost: p };
  } catch {
    return { moduleCost: false, projectCost: false };
  }
}

/** True when the record is tied to a project or a job. */
export function isProjectTagged(r: {
  project_id?: string | null;
  job_id?: string | null;
}): boolean {
  return !!(r.project_id || r.job_id);
}

/** May this caller see a cost on this record? */
export function mayShowCost(
  r: { project_id?: string | null; job_id?: string | null },
  g: ProjectAttributedGates
): boolean {
  return g.moduleCost && (!isProjectTagged(r) || g.projectCost);
}

/** Null `key` on every row whose cost this caller may not see. */
export function redactRowsCost<R extends { project_id?: string | null; job_id?: string | null }, K extends keyof R>(
  rows: R[],
  key: K,
  g: ProjectAttributedGates
): R[] {
  return rows.map((r) => (mayShowCost(r, g) ? r : { ...r, [key]: null }));
}

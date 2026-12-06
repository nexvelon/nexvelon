"use server";
import { requireSignedIn } from "@/lib/permissions/module-access";
import { requireAdmin } from "@/lib/permissions/resolve";

// JC-1 — server actions for the managed techs list. Mirrors
// manufacturers-actions.ts: uniform ActionResult, reads open to authenticated
// callers, writes gated by requireAdmin (the canonical admin gate). The Techs
// pane is admin-only; labour writes (financials:edit) live elsewhere.

import { revalidatePath } from "next/cache";
import {
  listTechs,
  createTech,
  updateTech,
  deleteTech,
} from "@/lib/api/techs";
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

function revalidate() {
  revalidatePath("/settings");
}

// A blank / non-numeric rate clears the default (null). Negative is rejected.
function parseRate(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const t = String(raw).trim();
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error("Cost rate must be a number.");
  if (n < 0) throw new Error("Cost rate can't be negative.");
  return n;
}

export async function listTechsAction(): Promise<ActionResult<DbTech[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireSignedIn(); if (__gate) return __gate; }
  try {
    return { ok: true, data: await listTechs() };
  } catch (e) {
    return fail(e);
  }
}

export async function createTechAction(
  name: string,
  defaultCostRate?: string | null
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const trimmed = name.trim();
    if (trimmed === "") return { ok: false, error: "Name is required." };
    const row = await createTech(trimmed, parseRate(defaultCostRate));
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

export async function renameTechAction(
  id: string,
  name: string
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const trimmed = name.trim();
    if (trimmed === "") return { ok: false, error: "Name is required." };
    const row = await updateTech(id, { name: trimmed });
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

// Combined name + default-rate edit, so the pane's inline editor is one atomic
// round-trip instead of a rename + a set-rate race.
export async function editTechAction(
  id: string,
  name: string,
  defaultCostRate: string | null
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const trimmed = name.trim();
    if (trimmed === "") return { ok: false, error: "Name is required." };
    const row = await updateTech(id, {
      name: trimmed,
      default_cost_rate: parseRate(defaultCostRate),
    });
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

export async function setTechRateAction(
  id: string,
  defaultCostRate: string | null
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const row = await updateTech(id, { default_cost_rate: parseRate(defaultCostRate) });
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

export async function setTechActiveAction(
  id: string,
  isActive: boolean
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const row = await updateTech(id, { is_active: isActive });
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    return fail(e);
  }
}

// PERM-DB-2 (0161) — link a tech to their login so they can read their own absences and
// certifications. Admin only (techs writes are Admin-only in the database).
export async function setTechLoginAction(
  id: string,
  profileId: string | null
): Promise<ActionResult<DbTech>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const row = await updateTech(id, { profile_id: profileId || null });
    revalidate();
    return { ok: true, data: row };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/techs_profile_id_key|duplicate/i.test(msg)) {
      return { ok: false, error: "That login is already linked to another tech." };
    }
    return fail(e);
  }
}

/** Logins Admin can link a tech to: active staff accounts. */
export async function listTechLoginOptionsAction(): Promise<ActionResult<{ id: string; label: string }[]>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("id, email, first_name, last_name, display_name, role, status")
      .eq("status", "Active")
      .neq("role", "ClientPortal")
      .order("email");
    if (error) throw new Error(error.message);
    return {
      ok: true,
      data: (data ?? []).map((p) => ({
        id: p.id as string,
        label:
          (p.display_name as string | null)?.trim() ||
          [p.first_name, p.last_name].filter(Boolean).join(" ").trim() ||
          (p.email as string),
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTechAction(
  id: string
): Promise<ActionResult<{ deleted: boolean }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const deleted = await deleteTech(id);
    revalidate();
    return { ok: true, data: { deleted } };
  } catch (e) {
    return fail(e);
  }
}

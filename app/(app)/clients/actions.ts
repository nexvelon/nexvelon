"use server";

import { requireModule } from "@/lib/permissions/module-access";
import { revalidatePath } from "next/cache";
import {
  createClient,
  createContact,
  createSite,
  deleteClient,
  deleteContact,
  deleteSite,
  getClientById,
  getClients,
  getContactsByClient,
  getSitesByClient,
  listSites,
  updateClient,
  updateContact,
  updateSite,
} from "@/lib/api/clients";
import {
  computeChanges,
  logActivity,
  type ActivityContext,
} from "@/lib/api/activity-log";
import { getCurrentProfile } from "@/lib/auth/profile";
import { can } from "@/lib/permissions/resolve";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteInvitationStorage } from "@/lib/api/invitation-storage";
import type {
  DbClientInsert,
  DbClientUpdate,
  DbClientWithCounts,
  DbClientStatus,
  DbClientPaymentTerms,
  DbClientCurrency,
  DbContact,
  DbContactInsert,
  DbContactUpdate,
  DbSite,
  DbSiteInsert,
  DbSiteStatus,
  DbSiteUpdate,
  DbSiteWithClient,
} from "@/lib/types/database";
import type { ParsedBulkClient, BulkAddress, BulkContact } from "@/lib/client-bulk-template";

// Server actions return a uniform { ok, ... } shape so client callers can
// toast failures without unwrapping thrown errors across the network.
export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  // POLISH-43 — optional `code` lets callers branch on a failure kind (e.g.
  // "not_found" → self-heal the list) without string-matching the message.
  | { ok: false; error: string; code?: string };

function fail(err: unknown): { ok: false; error: string } {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown error";
  return { ok: false, error: message };
}

// ----------------------------------------------------------------------------
// ACT-1 — per-entity "before" fetchers for the activity-log diff. Clients
// reuse the existing getClientById helper; sites + contacts get a thin
// inline lookup since the lib/api/clients.ts file only exposes by-parent
// listers for those (getSitesByClient / getContactsByClient).
// ----------------------------------------------------------------------------

async function getSiteByIdForDiff(id: string): Promise<DbSite | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("sites")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getSiteByIdForDiff: ${error.message}`);
  return (data as DbSite | null) ?? null;
}

async function getContactByIdForDiff(id: string): Promise<DbContact | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("contacts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getContactByIdForDiff: ${error.message}`);
  return (data as DbContact | null) ?? null;
}

// AUD-2 — roll a site's own event up onto its parent client's Activity timeline,
// carrying the site name so the row reads "added a site — Main St" and survives
// the site's deletion (denormalised label). parentLabel is left for the AUD-3
// global feed; the per-entity tabs render only entity_label.
function siteRollup(site: Pick<DbSite, "client_id" | "name">): ActivityContext {
  return {
    parentType: "client",
    parentId: site.client_id,
    entityLabel: site.name || null,
  };
}

// AUD-2 — a contact rolls up to its client when it has one, otherwise to its
// site (a site-scoped contact created from /sites/[id]). Either way the row
// carries the person's name so it stays readable after deletion.
function contactRollup(
  c: Pick<DbContact, "client_id" | "site_id" | "first_name" | "last_name">
): ActivityContext {
  const label =
    [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || null;
  if (c.client_id) {
    return { parentType: "client", parentId: c.client_id, entityLabel: label };
  }
  if (c.site_id) {
    return { parentType: "site", parentId: c.site_id, entityLabel: label };
  }
  return { entityLabel: label };
}

// ----------------------------------------------------------------------------
// CL-2 Phase 3 — expanded-field validation
// ----------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isBlank(v: unknown): boolean {
  return v == null || (typeof v === "string" && v.trim() === "");
}

/**
 * Validates the CL-2 expanded client payload. Partial-update friendly: each
 * rule only fires when its triggering field is present (and truthy) in the
 * payload, so an update that doesn't touch tax/portal/payment fields isn't
 * blocked by the stored row's state.
 *
 * The Guardian-OpCo rule additionally requires the caller to be an Admin —
 * mirrors the `requireAdmin()` gate used by app/(app)/users/actions.ts
 * (getCurrentProfile().role === "Admin").
 *
 * @returns null when valid, or the uniform { ok:false, error } on the first
 *          violation found.
 */
async function validateClientPayload(
  payload: DbClientInsert | DbClientUpdate
): Promise<{ ok: false; error: string } | null> {
  // tax_exempt = true → certificate number required
  if (payload.tax_exempt === true && isBlank(payload.tax_exempt_certificate_number)) {
    return {
      ok: false,
      error: "A tax-exempt certificate number is required when tax-exempt is enabled.",
    };
  }

  // portal_access_enabled = true → valid portal contact email required
  if (payload.portal_access_enabled === true) {
    const email = (payload.portal_contact_email ?? "").trim();
    if (email === "") {
      return {
        ok: false,
        error: "A portal contact email is required when portal access is enabled.",
      };
    }
    if (!EMAIL_RE.test(email)) {
      return { ok: false, error: "Portal contact email is not a valid email address." };
    }
  }

  // payment_terms = 'custom' → custom terms text required
  if (payload.payment_terms === "custom" && isBlank(payload.payment_terms_custom)) {
    return {
      ok: false,
      error: "Custom payment terms text is required when payment terms is 'custom'.",
    };
  }

  // allowed_opcos includes 'guardian' → caller must be Admin
  if (
    Array.isArray(payload.allowed_opcos) &&
    payload.allowed_opcos.includes("guardian")
  ) {
    const me = await getCurrentProfile();
    if (!me || me.role !== "Admin") {
      return { ok: false, error: "Only admins can grant Guardian access" };
    }
  }

  return null;
}

/**
 * When billing_same_as_primary_site is set, copy the address off the client's
 * first non-deleted site into the billing_* fields server-side (Phase 4 spec:
 * "server action handles the copy"). Returns a payload patch; on create there
 * is no client id / no sites yet, so this is effectively an edit-mode feature
 * and a no-op otherwise.
 */
async function applyBillingSameAsSite<T extends DbClientInsert | DbClientUpdate>(
  payload: T,
  clientId: string | null
): Promise<T> {
  if (payload.billing_same_as_primary_site !== true || !clientId) return payload;
  const sites = await getSitesByClient(clientId);
  const site = sites[0]; // getSitesByClient already filters deleted + orders
  if (!site) return payload;
  return {
    ...payload,
    billing_street: site.address_line1 ?? null,
    billing_unit: site.address_line2 ?? null,
    billing_city: site.city ?? null,
    billing_province: site.province ?? null,
    billing_postal: site.postal_code ?? null,
    billing_country: site.country ?? null,
  };
}

/**
 * Read helper exposed to the client drawer (a "use client" component can't
 * import the server-only lib/api). Mirrors the Phase 3 Guardian gate:
 * getCurrentProfile().role === "Admin".
 */
// SCOPE-1 — client/site/contact writes had NO permission check: any signed-in user
// could create, edit or delete clients, sites and contacts. Each now needs the
// clients permission for what it does (create · edit · delete), resolved
// server-side through can() (DB matrix + per-user overrides). SCOPE-3 — adding a
// client needs clients:create and adding a site needs sites:create (separate
// cells; Sales Rep holds both by default). RLS additionally limits writes to
// visible rows and re-checks the same permission (nx_has_perm, migration 0145).
const CLIENT_WRITE_DENIED: Record<"create" | "edit" | "delete", string> = {
  create: "You don't have permission to add clients.",
  edit: "You don't have permission to change clients, sites or contacts.",
  delete: "You don't have permission to remove clients, sites or contacts.",
};
const SITE_CREATE_DENIED = "You don't have permission to add sites.";

async function requireClientWrite(
  action: "create" | "edit" | "delete"
): Promise<{ ok: false; error: string } | null> {
  const me = await getCurrentProfile();
  if (!me) return { ok: false, error: "You're not signed in." };
  if (!(await can("clients", action))) return { ok: false, error: CLIENT_WRITE_DENIED[action] };
  return null;
}

/** SCOPE-3 — the signed-in creator, or a refusal. The creator always comes from
 *  the session, never from the browser's payload. */
async function requireCreator(
  resource: "clients" | "sites"
): Promise<{ ok: false; error: string } | { ok: true; userId: string }> {
  const me = await getCurrentProfile();
  if (!me) return { ok: false, error: "You're not signed in." };
  if (!(await can(resource, "create"))) {
    return { ok: false, error: resource === "clients" ? CLIENT_WRITE_DENIED.create : SITE_CREATE_DENIED };
  }
  return { ok: true, userId: me.id };
}

export async function getCurrentUserIsAdminAction(): Promise<
  ActionResult<{ isAdmin: boolean }>
> {
  try {
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    return { ok: true, data: { isAdmin: me.role === "Admin" } };
  } catch (e) {
    return fail(e);
  }
}

/** The current primary contact for a client (or null), for the drawer's
 *  Primary Contact section. Wraps the existing getContactsByClient helper. */
export async function getPrimaryContactAction(
  clientId: string
): Promise<ActionResult<DbContact | null>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const contacts = await getContactsByClient(clientId);
    const primary = contacts.find((c) => c.is_primary) ?? null;
    return { ok: true, data: primary };
  } catch (e) {
    return fail(e);
  }
}

// FIX-1: local requireAdmin() helper removed — its only consumers
// (listClientsAction's includeDeleted gate + restoreClientAction) were
// dropped with the hard-delete switch. The Guardian-OpCo Admin check in
// validateClientPayload reads getCurrentProfile().role directly inline.

/**
 * List clients for the view. FIX-1: dropped the `includeDeleted` param
 * + admin gate — hard-delete model means deleted rows don't exist.
 */
export async function listClientsAction(): Promise<
  ActionResult<DbClientWithCounts[]>
> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("clients"); if (__gate) return __gate; }
  try {
    const rows = await getClients();
    return { ok: true, data: rows };
  } catch (e) {
    return fail(e);
  }
}

// FIX-1: restoreClientAction removed entirely. There is no longer a
// soft-deleted state to restore from; deletes are immediate. Activity
// log entries for the deleted entity survive per ACT-1 design.

// ----------------------------------------------------------------------------
// Clients
// ----------------------------------------------------------------------------

export async function createClientAction(
  payload: DbClientInsert
): Promise<ActionResult<{ id: string }>> {
  try {
    const who = await requireCreator("clients");
    if (!who.ok) return who;
    const invalid = await validateClientPayload(payload);
    if (invalid) return invalid;
    // No site exists yet on first create, so the billing-copy is a no-op
    // here; kept for symmetry / future create-with-site flows.
    const finalPayload = await applyBillingSameAsSite(payload, null);
    // SCOPE-3 — the creator is the session user (a rep sees the clients they add).
    const row = await createClient({ ...finalPayload, created_by: who.userId });
    // ACT-1: best-effort log; never blocks the main mutation.
    await logActivity("client", row.id, "create", {});
    revalidatePath("/clients");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateClientAction(
  id: string,
  payload: DbClientUpdate
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("edit");
    if (denied) return denied;
    const invalid = await validateClientPayload(payload);
    if (invalid) return invalid;
    const finalPayload = await applyBillingSameAsSite(payload, id);

    // ACT-1: fetch the row BEFORE mutating so we can compute the diff.
    // Reuses the existing getClientById (returns {client, sites, contacts}
    // — we only need .client).
    const before = await getClientById(id);
    if (!before) return { ok: false, error: "Client not found" };

    const row = await updateClient(id, finalPayload);

    // ACT-1: log only when there's an actual change (skip no-op saves).
    const changes = computeChanges(
      before.client as unknown as Record<string, unknown>,
      finalPayload as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("client", id, "update", changes);
    }

    revalidatePath("/clients");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteClientAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("delete");
    if (denied) return denied;
    // POLISH-44 (CHANGE 5) — diagnostic logging on the soft-delete path.
    const me = await getCurrentProfile();
    console.error("[CLIENT SOFT DELETE]", { clientId: id, role: me?.role ?? null });
    // POLISH-44 — soft delete (stamp deleted_at). Sites/quotes/jobs/invoices/
    // contacts/attachments are intentionally PRESERVED (not cascaded).
    const deleted = await deleteClient(id);
    if (!deleted) {
      // 0-row means the client is already archived or the id is unknown — either
      // way the list is stale, so ask the caller to refresh (CHANGE 2 reuse).
      const result = {
        ok: false as const,
        error:
          "This client is already archived or no longer exists. Refreshing the list…",
        code: "not_found",
      };
      console.error("[CLIENT SOFT DELETE RESULT]", {
        ok: false,
        error: result.error,
      });
      return result;
    }
    // ACT-1: activity log survives (no FK on activity_log.entity_id).
    await logActivity("client", id, "delete", {});
    revalidatePath("/clients");
    console.error("[CLIENT SOFT DELETE RESULT]", { ok: true, error: null });
    return { ok: true, data: { id } };
  } catch (e) {
    const result = fail(e);
    console.error("[CLIENT SOFT DELETE RESULT]", {
      ok: false,
      error: result.error,
    });
    return result;
  }
}

/**
 * POLISH-45 — IRREVERSIBLE hard delete of a client and every related record
 * (sites, quotes, invoices, projects, contacts, inventory, attachments). Admin
 * only. Requires the caller to re-type the client's legal name (verified again
 * server-side). The DB cascade runs in a single atomic plpgsql function
 * (hard_delete_client, migration 0069) so a missed FK rolls back cleanly rather
 * than leaving partial state. Storage objects are removed best-effort after the
 * DB cascade succeeds. activity_log is intentionally preserved.
 */
export async function hardDeleteClientAction(
  clientId: string,
  confirmedName: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const me = await getCurrentProfile();
    console.error("[HARD DELETE START]", {
      clientId,
      role: me?.role ?? null,
      confirmedName,
    });
    if (me?.role !== "Admin") {
      return {
        ok: false,
        error: "Only admins can permanently delete a client.",
        code: "forbidden",
      };
    }

    const admin = createAdminClient();
    const { data: client, error: cErr } = await admin
      .from("clients")
      .select("id, name, legal_name")
      .eq("id", clientId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!client) return { ok: false, error: "Client not found.", code: "not_found" };

    // Server-side confirmation (never trust the client-side gate alone). The
    // expected string is the legal name, falling back to the display name.
    const expected = (client.legal_name?.trim() || client.name?.trim() || "");
    if (confirmedName.trim() !== expected) {
      console.error("[HARD DELETE FAILED]", {
        error: "name_mismatch",
        stepFailed: "verify",
      });
      return {
        ok: false,
        error: "Confirmation text does not match client name",
        code: "name_mismatch",
      };
    }

    // Collect owned entity ids + storage paths BEFORE the cascade removes them.
    const [siteRes, quoteRes, invRes, projRes, inviteRes] = await Promise.all([
      admin.from("sites").select("id").eq("client_id", clientId),
      admin.from("quotes").select("id").eq("client_id", clientId),
      admin.from("invoices").select("id").eq("client_id", clientId),
      admin.from("projects").select("id").eq("client_id", clientId),
      admin.from("client_invitations").select("token").eq("client_id", clientId),
    ]);
    const siteIds = (siteRes.data ?? []).map((r) => r.id as string);
    const quoteIds = (quoteRes.data ?? []).map((r) => r.id as string);
    const invoiceIds = (invRes.data ?? []).map((r) => r.id as string);
    const projectIds = (projRes.data ?? []).map((r) => r.id as string);
    const tokens = (inviteRes.data ?? [])
      .map((r) => r.token as string | null)
      .filter((t): t is string => !!t);

    const attach = (type: string, ids: string[]) =>
      admin.from("attachments").select("bucket,path").eq("entity_type", type).in("entity_id", ids);
    type AttachRow = { bucket: string; path: string };
    type AttachRes = { data: AttachRow[] | null };
    const attachPromises: PromiseLike<AttachRes>[] = [attach("client", [clientId])];
    if (siteIds.length) attachPromises.push(attach("site", siteIds));
    if (quoteIds.length) attachPromises.push(attach("quote", quoteIds));
    if (invoiceIds.length) attachPromises.push(attach("invoice", invoiceIds));
    if (projectIds.length) attachPromises.push(attach("project", projectIds));
    const attachResults = await Promise.all(attachPromises);
    const objects = attachResults.flatMap((r) => r.data ?? []);

    // Atomic DB cascade (migration 0069). All-or-nothing: a missed FK rolls back.
    const { error: rpcErr } = await admin.rpc("hard_delete_client", {
      p_client_id: clientId,
    });
    if (rpcErr) {
      console.error("[HARD DELETE FAILED]", {
        error: rpcErr.message,
        stepFailed: "rpc_cascade",
      });
      return {
        ok: false,
        error: `Permanent delete failed (no records were removed): ${rpcErr.message}`,
        code: "cascade_failed",
      };
    }

    // DB is gone; clean up storage objects (best-effort — files only).
    const byBucket = new Map<string, string[]>();
    for (const o of objects) {
      if (!o.path) continue;
      const arr = byBucket.get(o.bucket) ?? [];
      arr.push(o.path);
      byBucket.set(o.bucket, arr);
    }
    let removedFiles = 0;
    for (const [bucket, paths] of byBucket) {
      const { error: rmErr } = await admin.storage.from(bucket).remove(paths);
      if (rmErr) console.error("[HARD DELETE STEP]", { step: `storage:${bucket}`, error: rmErr.message });
      else removedFiles += paths.length;
    }
    for (const token of tokens) {
      await deleteInvitationStorage(token).catch(() => {});
    }
    console.error("[HARD DELETE STEP]", {
      step: "storage",
      removedFiles,
      invitationTokens: tokens.length,
    });

    await logActivity("client", clientId, "delete", {});
    revalidatePath("/clients");
    console.error("[HARD DELETE SUCCESS]", { clientId });
    return { ok: true, data: { id: clientId } };
  } catch (e) {
    const result = fail(e);
    console.error("[HARD DELETE FAILED]", { error: result.error, stepFailed: "exception" });
    return result;
  }
}

// ----------------------------------------------------------------------------
// Sites
// ----------------------------------------------------------------------------

/**
 * SITES-1 — cross-client site list for the dedicated /sites page. No
 * requireAdmin gate (general-purpose read, mirrors listClientsAction).
 */
export async function listSitesAction(
  filters?: { clientId?: string; status?: DbSiteStatus; search?: string }
): Promise<ActionResult<DbSiteWithClient[]>> {
  // PERM-GRANULAR-1 Step 3a — the Sites list is sites:view (was clients:view).
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("sites"); if (__gate) return __gate; }
  try {
    return { ok: true, data: await listSites(filters ?? {}) };
  } catch (e) {
    return fail(e);
  }
}

export async function createSiteAction(
  payload: DbSiteInsert
): Promise<ActionResult<{ id: string }>> {
  try {
    const who = await requireCreator("sites");
    if (!who.ok) return who;
    // SCOPE-3 — the creator is the session user; the database gives them the site.
    const row = await createSite({ ...payload, created_by: who.userId });
    await logActivity("site", row.id, "create", {}, siteRollup(row));
    revalidatePath("/clients");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function updateSiteAction(
  id: string,
  payload: DbSiteUpdate
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("edit");
    if (denied) return denied;
    const before = await getSiteByIdForDiff(id);
    if (!before) return { ok: false, error: "Site not found" };

    const row = await updateSite(id, payload);

    const changes = computeChanges(
      before as unknown as Record<string, unknown>,
      payload as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("site", id, "update", changes, siteRollup(before));
    }

    revalidatePath("/clients");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteSiteAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("delete");
    if (denied) return denied;
    // POLISH-46 (CHANGE 8) — soft-delete logging.
    const me = await getCurrentProfile();
    console.error("[SITE SOFT DELETE]", { siteId: id, role: me?.role ?? null });
    // AUD-2 — capture name + parent client BEFORE the soft delete so the
    // rolled-up "removed a site — …" row stays readable afterwards.
    const before = await getSiteByIdForDiff(id).catch(() => null);
    // POLISH-46 — soft delete (stamp deleted_at). Related records and the parent
    // client are intentionally PRESERVED (not cascaded, attachments kept).
    const deleted = await deleteSite(id);
    if (!deleted) {
      const result = {
        ok: false as const,
        error:
          "This site is already archived or no longer exists. Refreshing the list…",
        code: "not_found",
      };
      console.error("[SITE SOFT DELETE RESULT]", { ok: false, error: result.error });
      return result;
    }
    await logActivity(
      "site",
      id,
      "delete",
      {},
      before ? siteRollup(before) : {}
    );
    revalidatePath("/sites");
    revalidatePath("/clients");
    console.error("[SITE SOFT DELETE RESULT]", { ok: true, error: null });
    return { ok: true, data: { id } };
  } catch (e) {
    const result = fail(e);
    console.error("[SITE SOFT DELETE RESULT]", { ok: false, error: result.error });
    return result;
  }
}

/**
 * POLISH-46 — IRREVERSIBLE hard delete of a SINGLE site and everything beneath
 * it (invoices, projects, contacts, inventory, attachments), via the atomic
 * hard_delete_site() function (0070). Quotes are preserved (site link cleared).
 * The parent client is NEVER touched. Admin only; re-verifies the site name
 * server-side. Storage objects removed best-effort after the DB cascade.
 */
export async function hardDeleteSiteAction(
  siteId: string,
  confirmedName: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const me = await getCurrentProfile();
    console.error("[HARD DELETE SITE]", {
      siteId,
      role: me?.role ?? null,
      confirmedName,
    });
    if (me?.role !== "Admin") {
      return {
        ok: false,
        error: "Only admins can permanently delete a site.",
        code: "forbidden",
      };
    }

    const admin = createAdminClient();
    const { data: site, error: sErr } = await admin
      .from("sites")
      .select("id, name")
      .eq("id", siteId)
      .maybeSingle();
    if (sErr) throw new Error(sErr.message);
    if (!site) return { ok: false, error: "Site not found.", code: "not_found" };

    const expected = (site.name?.trim() || "");
    if (confirmedName.trim() !== expected) {
      console.error("[HARD DELETE SITE RESULT]", { ok: false, error: "name_mismatch" });
      return {
        ok: false,
        error: "Confirmation text does not match site name",
        code: "name_mismatch",
      };
    }

    // Collect owned project/invoice ids + attachment storage paths BEFORE the
    // cascade removes them. Quote attachments are NOT collected (quotes survive).
    const [projRes, invRes] = await Promise.all([
      admin.from("projects").select("id").eq("site_id", siteId),
      admin.from("invoices").select("id").eq("site_id", siteId),
    ]);
    const projectIds = (projRes.data ?? []).map((r) => r.id as string);
    const invoiceIds = (invRes.data ?? []).map((r) => r.id as string);

    const attach = (type: string, ids: string[]) =>
      admin.from("attachments").select("bucket,path").eq("entity_type", type).in("entity_id", ids);
    type AttachRes = { data: { bucket: string; path: string }[] | null };
    const attachPromises: PromiseLike<AttachRes>[] = [attach("site", [siteId])];
    if (projectIds.length) attachPromises.push(attach("project", projectIds));
    if (invoiceIds.length) attachPromises.push(attach("invoice", invoiceIds));
    const attachResults = await Promise.all(attachPromises);
    const objects = attachResults.flatMap((r) => r.data ?? []);

    const { error: rpcErr } = await admin.rpc("hard_delete_site", {
      p_site_id: siteId,
    });
    if (rpcErr) {
      console.error("[HARD DELETE SITE RESULT]", {
        ok: false,
        error: rpcErr.message,
        stepFailed: "rpc_cascade",
      });
      return {
        ok: false,
        error: `Permanent delete failed (no records were removed): ${rpcErr.message}`,
        code: "cascade_failed",
      };
    }

    const byBucket = new Map<string, string[]>();
    for (const o of objects) {
      if (!o.path) continue;
      const arr = byBucket.get(o.bucket) ?? [];
      arr.push(o.path);
      byBucket.set(o.bucket, arr);
    }
    let removedFiles = 0;
    for (const [bucket, paths] of byBucket) {
      const { error: rmErr } = await admin.storage.from(bucket).remove(paths);
      if (rmErr) console.error("[HARD DELETE SITE RESULT]", { step: `storage:${bucket}`, error: rmErr.message });
      else removedFiles += paths.length;
    }

    await logActivity("site", siteId, "delete", {});
    revalidatePath("/sites");
    revalidatePath("/clients");
    console.error("[HARD DELETE SITE RESULT]", { ok: true, siteId, removedFiles });
    return { ok: true, data: { id: siteId } };
  } catch (e) {
    const result = fail(e);
    console.error("[HARD DELETE SITE RESULT]", { ok: false, error: result.error });
    return result;
  }
}

// ----------------------------------------------------------------------------
// Contacts
// ----------------------------------------------------------------------------

export async function createContactAction(
  payload: DbContactInsert
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("edit");
    if (denied) return denied;
    const row = await createContact(payload);
    await logActivity("contact", row.id, "create", {}, contactRollup(row));
    // POLISH-58 — diagnostic for site-scoped contacts (CRUD on /sites/[id]).
    if (payload.site_id) {
      console.error("[SITE CONTACT CREATE]", { siteId: payload.site_id, contactId: row.id });
    }
    revalidatePath("/clients");
    revalidatePath(`/sites/${payload.site_id ?? ""}`);
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

// ----------------------------------------------------------------------------
// POLISH-61 — Bulk client import
// ----------------------------------------------------------------------------

const BULK_TERMS_MAP: Record<string, DbClientPaymentTerms> = {
  "due on receipt": "due_on_receipt",
  "net 7": "net_7",
  "net 15": "net_15",
  "net 30": "net_30",
  "net 60": "net_60",
  "net 90": "net_90",
};
const BULK_CURRENCIES: DbClientCurrency[] = ["CAD", "USD", "AED", "INR", "EUR"];
const BULK_STATUSES: DbClientStatus[] = ["Active", "Inactive", "Prospect", "Lost"];

function bulkAddrEmpty(a: BulkAddress): boolean {
  return ![a.country, a.province, a.street, a.unit, a.city, a.postal].some(
    (x) => (x ?? "").trim() !== ""
  );
}
function bulkContactRow(
  c: BulkContact,
  clientId: string,
  flags: Partial<DbContactInsert>
): DbContactInsert | null {
  const first = c.first_name?.trim() ?? "";
  const last = c.last_name?.trim() ?? "";
  const email = c.email?.trim() ?? "";
  if (!first && !last && !email) return null;
  return {
    client_id: clientId,
    site_id: null,
    first_name: first,
    last_name: last,
    email: email || null,
    phones: (c.phones ?? [])
      .filter((p) => p.number?.trim())
      .map((p) => ({ label: p.label || "Phone", number: p.number.trim() })),
    ...flags,
  };
}

export interface BulkImportResult {
  ok: boolean;
  /** PERM-ENFORCE-1 — set when the whole import is refused. */
  error?: string;
  createdCount: number;
  skippedCount: number;
  errors: Array<{ rowNumber: number; legal_name: string; error: string }>;
}

/**
 * POLISH-61 — create many clients from a parsed bulk template (one row per
 * client). Admin-only. Best-effort PER ROW: a failure on one row never blocks
 * the others (no whole-batch rollback). Reuses createClient (client_code gen,
 * POLISH-59) + createContact, and the copy-resolved inheritance model
 * (POLISH-54/55). Rows are parsed client-side; this re-validates the essentials.
 */
export async function bulkImportClientsAction(
  rows: ParsedBulkClient[]
): Promise<BulkImportResult> {
  const me = await getCurrentProfile();
  console.error("[BULK IMPORT START]", {
    role: me?.role ?? null,
    parsedCount: rows.length,
  });
  if (me?.role !== "Admin") {
    return {
      ok: false,
      error: me ? "Only admins can bulk import clients." : "You're not signed in.",
      createdCount: 0,
      skippedCount: rows.length,
      errors: [{ rowNumber: 0, legal_name: "", error: "Only admins can bulk import clients." }],
    };
  }

  let createdCount = 0;
  let skippedCount = 0;
  const errors: BulkImportResult["errors"] = [];

  for (const row of rows) {
    const d = row.data;
    const legalName = d.legal_name?.trim() ?? "";
    // Trust the parser's validation, but re-guard the essentials server-side.
    if (!row.valid || !legalName || bulkAddrEmpty(d.company)) {
      skippedCount++;
      const msg = row.errors?.length
        ? row.errors.join("; ")
        : "Missing required fields (legal name / company address).";
      console.error("[BULK IMPORT CLIENT SKIPPED]", { rowNumber: row.rowNumber, legal_name: legalName, errors: msg });
      errors.push({ rowNumber: row.rowNumber, legal_name: legalName, error: msg });
      continue;
    }

    try {
      // ── Address inheritance (copy-resolved + flags) ──
      const billingProvided = !bulkAddrEmpty(d.billing);
      const billingSameAsCompany = !billingProvided;
      const billingVals = billingSameAsCompany ? d.company : d.billing;

      let mailingSameAsBilling = false;
      let mailingSameAsCompany = false;
      let mailingVals: BulkAddress;
      if (d.mailing_same_as === "Billing") {
        mailingSameAsBilling = true;
        mailingVals = billingVals;
      } else if (d.mailing_same_as === "Company") {
        mailingSameAsCompany = true;
        mailingVals = d.company;
      } else if (bulkAddrEmpty(d.mailing)) {
        // Infer: prefer same-as-billing when billing was provided, else company.
        if (billingProvided) {
          mailingSameAsBilling = true;
          mailingVals = billingVals;
        } else {
          mailingSameAsCompany = true;
          mailingVals = d.company;
        }
      } else {
        mailingVals = d.mailing;
      }

      const status = (BULK_STATUSES as string[]).includes(d.status?.trim())
        ? (d.status.trim() as DbClientStatus)
        : "Active";
      const terms = BULK_TERMS_MAP[(d.payment_terms ?? "").trim().toLowerCase()] ?? undefined;
      const currency = (BULK_CURRENCIES as string[]).includes((d.currency ?? "").trim().toUpperCase())
        ? ((d.currency.trim().toUpperCase()) as DbClientCurrency)
        : undefined;
      const n = (x: string) => (x?.trim() ? x.trim() : null);

      const payload: DbClientInsert = {
        name: n(d.display_name) ?? legalName,
        legal_name: legalName,
        status,
        default_opco: "integrated_solutions",
        company_address_line1: n(d.company.street),
        company_address_line2: n(d.company.unit),
        company_address_city: n(d.company.city),
        company_address_province: n(d.company.province),
        company_address_postal: n(d.company.postal),
        company_address_country: n(d.company.country),
        billing_street: n(billingVals.street),
        billing_unit: n(billingVals.unit),
        billing_city: n(billingVals.city),
        billing_province: n(billingVals.province),
        billing_postal: n(billingVals.postal),
        billing_country: n(billingVals.country),
        billing_same_as_company: billingSameAsCompany,
        mailing_street: n(mailingVals.street),
        mailing_unit: n(mailingVals.unit),
        mailing_city: n(mailingVals.city),
        mailing_province: n(mailingVals.province),
        mailing_postal: n(mailingVals.postal),
        mailing_country: n(mailingVals.country),
        mailing_same_as_billing: mailingSameAsBilling,
        mailing_same_as_company: mailingSameAsCompany,
        client_hst_gst_number: n(d.hst_gst_number),
        tax_exempt: d.tax_exempt ?? false,
        tax_exempt_certificate_number: n(d.tax_exempt_reason),
        payment_terms: terms,
        preferred_currency: currency,
        notes: n(d.notes),
      };

      const client = await createClient(payload); // auto-generates client_code

      const contactRows = [
        bulkContactRow(d.primary, client.id, { is_primary: true }),
        bulkContactRow(d.ap, client.id, { is_accounts_payable: true }),
      ].filter((c): c is DbContactInsert => c !== null);
      for (const c of contactRows) {
        await createContact(c);
      }

      createdCount++;
      console.error("[BULK IMPORT CLIENT CREATED]", {
        rowNumber: row.rowNumber,
        legal_name: legalName,
        clientId: client.id,
        contactsCreated: contactRows.length,
      });
    } catch (e) {
      skippedCount++;
      const msg = e instanceof Error ? e.message : "Failed to create client.";
      console.error("[BULK IMPORT CLIENT SKIPPED]", { rowNumber: row.rowNumber, legal_name: legalName, errors: msg });
      errors.push({ rowNumber: row.rowNumber, legal_name: legalName, error: msg });
    }
  }

  revalidatePath("/clients");
  console.error("[BULK IMPORT END]", { createdCount, skippedCount });
  return { ok: true, createdCount, skippedCount, errors };
}

export async function updateContactAction(
  id: string,
  payload: DbContactUpdate
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("edit");
    if (denied) return denied;
    const before = await getContactByIdForDiff(id);
    if (!before) return { ok: false, error: "Contact not found" };

    const row = await updateContact(id, payload);

    const changes = computeChanges(
      before as unknown as Record<string, unknown>,
      payload as Record<string, unknown>
    );
    if (Object.keys(changes).length > 0) {
      await logActivity("contact", id, "update", changes, contactRollup(before));
    }

    // POLISH-58 — diagnostic for site-scoped contacts (CRUD on /sites/[id]).
    const siteId = (payload.site_id ?? before.site_id) as string | null;
    if (siteId) {
      console.error("[SITE CONTACT UPDATE]", { siteId, contactId: id });
      revalidatePath(`/sites/${siteId}`);
    }
    revalidatePath("/clients");
    return { ok: true, data: { id: row.id } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteContactAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const denied = await requireClientWrite("delete");
    if (denied) return denied;
    // AUD-2 — capture name + parent before the hard delete for the rolled-up row.
    const before = await getContactByIdForDiff(id).catch(() => null);
    // FIX-1: hard delete.
    const deleted = await deleteContact(id);
    if (!deleted) {
      return { ok: false, error: "Contact not found" };
    }
    await logActivity(
      "contact",
      id,
      "delete",
      {},
      before ? contactRollup(before) : {}
    );
    revalidatePath("/clients");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

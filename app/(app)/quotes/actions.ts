"use server";
import { parseAuditDeleteMode, recordAuditDeletion, snapshotAuditRows } from "@/lib/api/audit-deletions";
import { can } from "@/lib/permissions/resolve";
import { requireModule } from "@/lib/permissions/module-access";
import { requireAdmin } from "@/lib/permissions/resolve";

// Chunk F-1a — quotes server actions (plumbing; no UI cutover yet). Uniform
// ActionResult shape mirroring the other action files; RLS gates reads/writes
// to authenticated callers. revalidate the quotes paths on write.

import { revalidatePath } from "next/cache";
import {
  deleteQuote,
  getQuoteById,
  listQuotes,
  listProjectsReferencingQuote,
  upsertQuote,
  mintQuoteNumber,
  quoteNumberTaken,
  updateQuoteNumber,
  updateQuoteDate,
} from "@/lib/api/quotes";
import { deleteAttachmentsForEntity } from "@/app/(app)/attachments/actions";
import {
  getQuoteAuditEvents,
  logQuoteAuditEvent,
  deleteQuoteAuditById,
  deleteAllQuoteAuditForQuote,
} from "@/lib/api/quote-audit";
import { getCurrentProfile } from "@/lib/auth/profile";
import { getClients, getSitesByClient } from "@/lib/api/clients";
import { getProjectRow } from "@/lib/api/projects";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import { diffQuote } from "@/lib/quote-audit-diff";
import { newId, round2 } from "@/lib/quote-helpers";
import { getProductRowById } from "@/lib/api/products";
import { businessDateISO, formatCurrency } from "@/lib/format";
import { adaptClient, adaptSite } from "@/lib/quotes/picker-adapters";
import { redactQuote, resolveFieldGates } from "@/lib/permissions/field-redaction";
import {
  createQuotePortalSend,
  getQuotePortalOverview,
  deleteAcceptance,
  type QuotePortalOverview,
  type DeliveryMode,
  type PortalRecipientInput,
} from "@/lib/api/quote-portal";
import {
  sendQuotePortalEmail,
  sendQuoteAttachmentEmail,
} from "@/lib/auth/email";
import { resolveCurrentSender } from "@/lib/email/dispatch";
import { getClientById, getSiteById, getContactsByClient, getContactsBySite } from "@/lib/api/clients";
import type { DbContact } from "@/lib/types/database";
import type { BuilderLineItem, Client, Quote, Site } from "@/lib/types";
import type { DbQuoteAuditLog } from "@/lib/types/database";
import { serviceContractQuoteIssues } from "@/lib/recurring/quote-terms";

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

export async function listQuotesAction(): Promise<ActionResult<Quote[]>> {
  try {
    // REP-3 — was ungated (RLS-only). The quotes list surface (and now the
    // pipeline report) both sit behind quotes access, so require quotes:view.
    const gate = await requireQuotesPermission("view");
    if (!gate.ok) return gate;
    // SEC-1 — strip cost/margin/internal from the wire per the caller's gates.
    const quotes = await listQuotes();
    const gates = await resolveFieldGates();
    return { ok: true, data: quotes.map((q) => redactQuote(q, gates)) };
  } catch (e) {
    return fail(e);
  }
}

export async function getQuoteByIdAction(
  id: string
): Promise<ActionResult<Quote | null>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("quotes"); if (__gate) return __gate; }
  try {
    // SEC-1 — this fed the builder & detail view fully unredacted (RLS-only).
    // Strip cost/margin/internal per the caller's gates. A redacted caller can
    // still edit; upsertQuoteAction restores the values from the prior blob.
    const quote = await getQuoteById(id);
    // PERM-ENFORCE-1 — the read runs through the caller's session, so a quote on a
    // site they don't hold, or (at own-only) one they don't own, comes back empty.
    // Refuse instead of a success with no data, which would hide the refusal.
    if (!quote) return { ok: false, error: "This quote doesn't exist or isn't available to you." };
    const gates = await resolveFieldGates();
    return { ok: true, data: redactQuote(quote, gates) };
  } catch (e) {
    return fail(e);
  }
}

// BUGFIX (quotes) — picker data for the EDIT route. The "new" route fetches +
// adapts clients/sites in its server component and passes them to QuoteBuilder;
// the edit route is a client component, so it calls this action instead. Same
// adapters (lib/quotes/picker-adapters) → identical picker behaviour on both
// routes. Returns clients + a client_id → sites map matching the override props.
export interface QuotePickerData {
  clients: Client[];
  sitesByClient: Record<string, Site[]>;
}

export async function getQuotePickerDataAction(): Promise<
  ActionResult<QuotePickerData>
> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("quotes"); if (__gate) return __gate; }
  try {
    const dbClients = await getClients();
    const sitesByClient: Record<string, Site[]> = {};
    if (dbClients.length > 0) {
      const results = await Promise.all(
        dbClients.map(async (c) => ({
          id: c.id,
          sites: await getSitesByClient(c.id),
        }))
      );
      for (const { id, sites } of results) {
        sitesByClient[id] = sites.map(adaptSite);
      }
    }
    return {
      ok: true,
      data: { clients: dbClients.map(adaptClient), sitesByClient },
    };
  } catch (e) {
    return fail(e);
  }
}

// PROJ2-5 — validate the quote's intended conversion target BEFORE persisting.
// Enforces the same shape as the 0086 CHECK plus a cross-reference the DB can't
// do: a change_order target must be a real project on the quote's OWN site AND
// client. Returns a typed error string, or null when valid.
async function validateIntendedTarget(quote: Quote): Promise<string | null> {
  const kind = quote.intendedTargetKind ?? null;
  const projectId = quote.intendedTargetProjectId ?? null;

  if (kind === null || kind === "new_project" || kind === "service_contract") {
    // A non-change-order intent never carries a project id (RECUR-2: a
    // service-contract quote converts into a contract, never onto a project).
    return projectId ? "invalid_convert_target" : null;
  }

  // kind === "change_order"
  if (!projectId) return "invalid_convert_target";
  const project = await getProjectRow(projectId);
  if (!project) return "invalid_convert_target";
  // The change order must live on the quote's site and client.
  if (project.site_id !== (quote.siteId ?? null)) return "invalid_convert_target";
  if (project.client_id !== (quote.clientId ?? null)) return "invalid_convert_target";
  return null;
}

/**
 * SEC-1 — a caller without quotes:viewMargin / quotes:viewInternal receives a
 * quote whose cost, margin, internal notes, and labour tech-names were nulled on
 * read. If they save, those nulls would clobber the real values in the jsonb
 * blob. Restore them here, server-side, from the prior row (matched by line id).
 * A genuinely NEW product line re-derives its cost from the product default so
 * the persisted cost stays truthful (never a fabricated zero, §2.8).
 */
async function restoreRedactedQuoteFields(
  incoming: Quote,
  prior: Quote | null,
  gates: { quoteMargin: boolean; quoteInternal: boolean }
): Promise<Quote> {
  if (gates.quoteMargin && gates.quoteInternal) return incoming;

  // Index prior section lines by id for O(1) restore.
  const priorById = new Map<string, BuilderLineItem>();
  for (const section of prior?.sections ?? []) {
    for (const item of section.items) priorById.set(item.id, item);
  }

  // Re-derive cost for brand-new product lines (no prior) from the catalog.
  const newProductIds = new Set<string>();
  if (!gates.quoteMargin) {
    for (const section of incoming.sections ?? []) {
      for (const item of section.items) {
        if (!priorById.has(item.id) && item.productId) {
          newProductIds.add(item.productId);
        }
      }
    }
  }
  const productCost = new Map<string, number | null>();
  await Promise.all(
    [...newProductIds].map(async (pid) => {
      const row = await getProductRowById(pid);
      productCost.set(pid, row?.default_unit_cost ?? null);
    })
  );

  const sections = incoming.sections
    ? await Promise.all(incoming.sections.map(async (section) => ({
    ...section,
    items: await Promise.all(section.items.map(async (item) => {
      let next = item;
      if (!gates.quoteMargin) {
        const priorItem = priorById.get(item.id);
        // The real cost: kept from the prior blob for an existing line, or
        // re-derived from the catalog default for a brand-new product line.
        const cost = priorItem
          ? priorItem.unitCost
          : item.productId
            ? productCost.get(item.productId) ?? null
            : next.unitCost; // non-product new line: no cost source, keep as-is
        // Recompute margin from the real cost and the (possibly edited) selling
        // price so it stays truthful — the redacted caller can change price but
        // never saw cost/margin. Fall back to the prior margin when price is 0.
        const margin =
          cost != null && item.unitPrice > 0
            ? round2(((item.unitPrice - cost) / item.unitPrice) * 100)
            : priorItem?.margin ?? next.margin;
        next = { ...next, unitCost: cost, margin };

        // INV-FIX-1 — the redacted caller received the lot draws with their costs
        // nulled; restore the real draws from the prior blob (they can't plan or
        // pick lots — that needs cost visibility). If they changed the quantity of
        // a planned, NOT-yet-committed line, the plan no longer covers it: drop it
        // and fall back to the catalog figure, labelled as an estimate (§2.8),
        // until someone who can see stock cost re-plans the line.
        if (priorItem) {
          next = {
            ...next,
            stockDraws: priorItem.stockDraws,
            committedDraws: priorItem.committedDraws,
            stockSource: priorItem.stockSource,
            costSource: priorItem.costSource,
          };
          const planned = (priorItem.stockDraws?.length ?? 0) > 0;
          const committed = (priorItem.committedDraws?.length ?? 0) > 0;
          if (planned && !committed && item.qty !== priorItem.qty) {
            const catalogCost = item.productId
              ? ((await getProductRowById(item.productId))?.default_unit_cost ?? null)
              : null;
            next = {
              ...next,
              stockDraws: undefined,
              stockSource: undefined,
              costSource: "catalog_estimate",
              unitCost: catalogCost,
              margin:
                catalogCost != null && item.unitPrice > 0
                  ? round2(((item.unitPrice - catalogCost) / item.unitPrice) * 100)
                  : next.margin,
            };
          }
        }
      }
      if (!gates.quoteInternal) {
        const priorItem = priorById.get(item.id);
        const priorTech = priorItem?.labour?.techName;
        if (next.labour && priorTech != null) {
          next = { ...next, labour: { ...next.labour, techName: priorTech } };
        }
      }
      return next;
    })),
  })))
    : undefined;

  return {
    ...incoming,
    ...(sections ? { sections } : {}),
    // Restore the PM-only internal notes the redacted caller never received.
    ...(gates.quoteInternal ? {} : { internalNotes: prior?.internalNotes }),
  };
}

export async function upsertQuoteAction(
  quote: Quote
): Promise<ActionResult<Quote>> {
  try {
    // AUDIT-1: capture the prior row BEFORE the upsert so we can detect a
    // first-create and status transitions.
    const prior = await getQuoteById(quote.id);

    // SCOPE-1 — this action had NO permission check: any signed-in user (View Only
    // included) could create or edit any quote and set it to Approved through the
    // server. Now: create needs quotes:create, edit needs quotes:edit, and moving
    // a quote INTO Approved is Admin-only (Jay's rule; a client accepting through
    // the portal is a separate, token-gated path). RLS additionally limits writes
    // to quotes on sites the user holds.
    const me = await getCurrentProfile();
    if (!me) return { ok: false, error: "You're not signed in." };
    const gate = await requireQuotesPermission(prior ? "edit" : "create");
    if (!gate.ok) {
      return { ok: false, error: prior ? "You don't have permission to edit quotes." : "You don't have permission to create quotes." };
    }
    const isAdmin = me.role === "Admin" && me.status === "Active";
    if (quote.status === "Approved" && prior?.status !== "Approved" && !isAdmin) {
      return { ok: false, error: "Only an Admin can approve a quote." };
    }
    if (!isAdmin && !quote.siteId) {
      return { ok: false, error: "Choose one of the sites assigned to you before this quote can be saved." };
    }

    // DATA-FIX-1 — the quote NUMBER is server-owned once a quote exists: only
    // updateQuoteNumberAction (which refuses a number already in use) changes it,
    // so an ordinary save can never write a duplicate. On create, a number another
    // quote already uses (a re-rendered builder, a stale screen, an old local copy)
    // is replaced by a freshly minted one rather than saved as a second copy.
    if (prior) {
      quote = { ...quote, number: prior.number };
    } else {
      const wanted = (quote.number ?? "").trim();
      if (!wanted || (await quoteNumberTaken(wanted, quote.id))) {
        quote = { ...quote, number: await mintQuoteNumber() };
      }
    }

    // SEC-1 — a redacted caller (no viewMargin/viewInternal) never received the
    // real cost/margin/internal fields; restore them from `prior` so their save
    // cannot clobber the blob with the nulls we sent them.
    const gates = await resolveFieldGates();
    // PERM-GRANULAR-1 Step 2.3 — seeing cost/margin (quotes:viewMargin) and changing it
    // (quotes:editCost) are separate switches. A caller who can see but not change cost
    // gets the same restore-on-save as one who can't see it.
    const canEditQuoteCost = gates.quoteMargin && (await can("quotes", "editCost"));
    quote = await restoreRedactedQuoteFields(quote, prior, {
      quoteMargin: canEditQuoteCost,
      quoteInternal: gates.quoteInternal,
    });

    // RECUR-2 — the contract link is SERVER-OWNED: only the conversion action sets
    // it. A builder save can neither forge one nor erase an existing one, and a
    // quote that converted into a contract stays Converted.
    if (prior?.contractId) {
      quote = { ...quote, contractId: prior.contractId, status: "Converted" };
    } else if (quote.contractId) {
      quote = { ...quote, contractId: undefined };
    }
    // RECUR-2 — a service-contract quote becomes Converted ONLY by the conversion
    // action (which creates the contract). Any other path flipping it to Converted
    // would lock the quote with no contract behind it — monitored, never billed.
    if (
      quote.status === "Converted" &&
      prior?.status !== "Converted" &&
      quote.intendedTargetKind === "service_contract" &&
      !quote.contractId
    ) {
      return {
        ok: false,
        error: "A service-contract quote is converted with “Convert to Contract” on the quote, which creates the contract.",
      };
    }

    // PROJ2-5 — reject an inconsistent intended conversion target before write.
    const targetError = await validateIntendedTarget(quote);
    if (targetError) return { ok: false, error: targetError };

    // QUOTES-5 defense-in-depth: block ANY path that flips a not-yet-Sent quote
    // to Sent without a client + site. sendQuoteAction is the canonical
    // validated Draft→Sent path; this catches direct upsert writes (the old
    // builder button, future callers, or a crafted API payload).
    if (quote.status === "Sent") {
      const wasNotSent = !prior || prior.status !== "Sent";
      if (wasNotSent && (!quote.clientId || !quote.siteId)) {
        return {
          ok: false,
          error: "Cannot mark quote as Sent without a client and site.",
        };
      }
    }

    const saved = await upsertQuote(quote);
    revalidatePath("/quotes");
    revalidatePath(`/quotes/${quote.id}`);

    // AUDIT-1: log create + status-change events. Never let an audit failure
    // break the save (logQuoteAuditEvent already swallows its own errors).
    try {
      const actor = await resolveAuditActor();
      if (!prior) {
        await logQuoteAuditEvent({
          quoteId: quote.id,
          actorId: actor.id,
          actorName: actor.name,
          eventType: "created",
          changes: { status: { from: null, to: saved.status } },
        });
      } else {
        // AUDIT-1: status transition (its own event).
        if (prior.status !== saved.status) {
          const changes: Record<string, unknown> = {
            status: { from: prior.status, to: saved.status },
          };
          if (saved.status === "Revision") {
            changes.rejectionReason = saved.rejectionReason ?? null;
            changes.rejectionSource = saved.rejectionSource ?? null;
          }
          if (saved.status === "Closed") {
            changes.closingReason = saved.closingReason ?? null;
          }
          await logQuoteAuditEvent({
            quoteId: quote.id,
            actorId: actor.id,
            actorName: actor.name,
            eventType: "status_changed",
            changes,
          });
        }
        // AUDIT-2: content diff. ONE "updated" event per save listing every
        // change. A single save may emit BOTH status_changed AND updated.
        const contentChanges = diffQuote(prior, saved);
        if (contentChanges.length > 0) {
          await logQuoteAuditEvent({
            quoteId: quote.id,
            actorId: actor.id,
            actorName: actor.name,
            eventType: "updated",
            changes: { items: contentChanges },
          });
        }
      }
    } catch (auditErr) {
      console.error("[quote_audit_log] event logging failed:", auditErr);
    }

    // SEC-1 — the write restored the real cost/margin/internal fields; strip
    // them again on the way back so a redacted caller never sees them echoed.
    return { ok: true, data: redactQuote(saved, gates) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/row-level security/i.test(message)) {
      return { ok: false, error: "You can only save quotes on sites assigned to you." };
    }
    return fail(e);
  }
}

// AUDIT-1: resolve the current actor for an audit row — id from the session,
// display name from the profile (falling back to email, then id).
async function resolveAuditActor(): Promise<{
  id: string | null;
  name: string | null;
}> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const profile = await getCurrentProfile();
    const composed = [profile?.first_name, profile?.last_name]
      .filter(Boolean)
      .join(" ")
      .trim();
    const name =
      profile?.display_name?.trim() ||
      composed ||
      profile?.email ||
      user?.email ||
      user?.id ||
      null;
    return { id: user?.id ?? null, name };
  } catch {
    return { id: null, name: null };
  }
}

// AUDIT-1: admin-only read of a quote's audit trail (RLS enforces admin-only).
export async function getQuoteAuditEventsAction(
  quoteId: string
): Promise<ActionResult<DbQuoteAuditLog[]>> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireModule("quotes"); if (__gate) return __gate; }
  try {
    const events = await getQuoteAuditEvents(quoteId);
    return { ok: true, data: events };
  } catch (e) {
    return fail(e);
  }
}

// QUOTES-2 — the durable server guard for "Send to Client". Takes only an id
// and RE-READS the quote from the DB, so a crafted client payload can't bypass
// the check by spreading a different status/client/site. Only a Draft with both
// a client AND a site may transition to Sent. Delegates the actual write to
// upsertQuoteAction so the status_changed audit event + revalidate still fire.
// (No email is dispatched yet — that's a future ticket; this is the surface it
// will hang off.)
export async function sendQuoteAction(
  quoteId: string
): Promise<ActionResult<Quote>> {
  try {
    const quote = await getQuoteById(quoteId);
    if (!quote) return { ok: false, error: "Quote not found" };
    if (quote.status !== "Draft" || !quote.clientId || !quote.siteId) {
      throw new Error(
        `Cannot send: status=${quote.status}, client_id=${
          quote.clientId ?? "null"
        }, site_id=${quote.siteId ?? "null"}`
      );
    }
    return await upsertQuoteAction({ ...quote, status: "Sent" });
  } catch (e) {
    return fail(e);
  }
}

function portalBaseUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? "https://app.nexvelonglobal.com";
}

export interface QuoteRecipientOption {
  name: string;
  email: string;
  role: string | null; // title / role for display
  source: "client_contact" | "site_contact" | "employee";
}

function contactToOption(c: DbContact, source: "client_contact" | "site_contact"): QuoteRecipientOption | null {
  if (!c.email) return null;
  const name = [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || c.email;
  return { name, email: c.email, role: c.title ?? null, source };
}

/** QUOTE-PORTAL-2 — the recipient picker's data: client contacts, site contacts,
 *  and employees (each with name/role/email). Gated quotes:view. */
export async function getQuoteRecipientOptionsAction(quoteId: string): Promise<
  ActionResult<{ clientContacts: QuoteRecipientOption[]; siteContacts: QuoteRecipientOption[]; employees: QuoteRecipientOption[] }>
> {
  try {
    const gate = await requireQuotesPermission("view");
    if (!gate.ok) return gate;
    const quote = await getQuoteById(quoteId);
    if (!quote) return { ok: false, error: "Quote not found." };

    const clientContacts = quote.clientId
      ? (await getContactsByClient(quote.clientId))
          .map((c) => contactToOption(c, "client_contact"))
          .filter((o): o is QuoteRecipientOption => o !== null)
      : [];
    const siteContacts = quote.siteId
      ? (await getContactsBySite(quote.siteId))
          .map((c) => contactToOption(c, "site_contact"))
          .filter((o): o is QuoteRecipientOption => o !== null)
      : [];

    const supabase = await createSupabaseServerClient();
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, first_name, last_name, display_name, email, title, status")
      .neq("status", "Terminated");
    const employees: QuoteRecipientOption[] = ((profs ?? []) as {
      first_name: string | null;
      last_name: string | null;
      display_name: string | null;
      email: string | null;
      title: string | null;
    }[])
      .filter((p) => !!p.email)
      .map((p) => ({
        name:
          p.display_name?.trim() ||
          [p.first_name, p.last_name].filter(Boolean).join(" ").trim() ||
          p.email!,
        email: p.email!,
        role: p.title ?? "Employee",
        source: "employee" as const,
      }));

    return { ok: true, data: { clientContacts, siteContacts, employees } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * QUOTE-PORTAL-2 — send a quote to chosen recipients (To/Cc) as a link or an
 * attachment. Captures the immutable snapshot + safe PDF, mints a per-'to'
 * recipient link (revoking any prior open link — item 9), flips a Draft to Sent,
 * and emails per the delivery mode. The "Cc never gets a signing link" rule is
 * enforced here (link emails go only to To) and in the schema. Gated quotes:edit.
 */
export async function sendQuotePortalAction(input: {
  quoteId: string;
  deliveryMode: DeliveryMode;
  recipients: PortalRecipientInput[];
}): Promise<ActionResult<{ links: { email: string; url: string }[]; emailWarning: string | null }>> {
  try {
    const gate = await requireQuotesPermission("edit");
    if (!gate.ok) return gate;

    const recipients = (input.recipients ?? [])
      .map((r) => ({ ...r, email: r.email.trim() }))
      .filter((r) => r.email);
    const invalid = recipients.find((r) => !r.email.includes("@"));
    if (invalid) return { ok: false, error: `"${invalid.email}" is not a valid email address.` };
    const toRecipients = recipients.filter((r) => r.role === "to");
    if (toRecipients.length === 0) {
      return { ok: false, error: "Add at least one To recipient." };
    }
    const mode: DeliveryMode = input.deliveryMode === "attachment" ? "attachment" : "link";

    const quote = await getQuoteById(input.quoteId);
    if (!quote) return { ok: false, error: "Quote not found." };
    if (!quote.clientId) return { ok: false, error: "Add a client to the quote before sending it." };
    // RECUR-2 — a service-contract quote is only signable once its recurring terms
    // are complete: the client signs the cadence + monthly fees the contract will
    // bill, so an incomplete one would produce a signature we can't convert.
    const scIssues = serviceContractQuoteIssues(quote);
    if (scIssues.length > 0) {
      return {
        ok: false,
        error: `This service-contract quote isn't ready to sign: ${scIssues.join(" ")}`,
      };
    }
    if (quote.status === "Draft" && !quote.siteId) {
      return { ok: false, error: "Add a service site to the quote before sending it." };
    }

    // Resolve display parties for the PDF (names/addresses only — never internal figures).
    const dbClient = quote.clientId ? await getClientById(quote.clientId) : null;
    const dbSite = quote.siteId ? await getSiteById(quote.siteId) : null;
    const parties = {
      client: dbClient ? adaptClient(dbClient.client) : undefined,
      site: dbSite ? adaptSite(dbSite) : undefined,
    };

    const result = await createQuotePortalSend({
      quoteId: input.quoteId,
      deliveryMode: mode,
      recipients,
      parties,
      sentBy: gate.actorId,
    });

    if (quote.status === "Draft") {
      const flip = await upsertQuoteAction({ ...quote, status: "Sent" });
      if (!flip.ok) return flip;
    }

    const sender = await resolveCurrentSender();
    const base = portalBaseUrl();
    const total = quote.total != null ? formatCurrency(quote.total) : null;
    const links: { email: string; url: string }[] = [];
    let emailWarning: string | null = null;

    // Attachment mode: the PDF goes to To + Cc (one email). The link is sent
    // SEPARATELY to To only (below). Cc therefore never receives a link.
    if (mode === "attachment") {
      const ccEmails = recipients.filter((r) => r.role === "cc").map((r) => r.email);
      try {
        await sendQuoteAttachmentEmail({
          to: toRecipients.map((r) => r.email),
          cc: ccEmails,
          quoteNumber: quote.number,
          total,
          pdfBuffer: result.proposalPdf,
          pdfFilename: `Quote_${quote.number}.pdf`,
          sender,
          quoteId: input.quoteId,
          sentBy: gate.actorId,
        });
      } catch (e) {
        emailWarning = e instanceof Error ? e.message : String(e);
        console.error("[quote-portal] attachment email failed:", e);
      }
    }

    // Signing link → To recipients ONLY, in both modes.
    for (const rec of result.recipients.filter((r) => r.role === "to" && r.token)) {
      const url = `${base.replace(/\/$/, "")}/q/${rec.token}`;
      links.push({ email: rec.email, url });
      try {
        await sendQuotePortalEmail({
          to: rec.email,
          token: rec.token!,
          baseUrl: base,
          quoteNumber: quote.number,
          total,
          sender,
          quoteId: input.quoteId,
          sentBy: gate.actorId,
        });
      } catch (e) {
        emailWarning = e instanceof Error ? e.message : String(e);
        console.error("[quote-portal] link email failed (link still valid):", e);
      }
    }

    revalidatePath("/quotes");
    revalidatePath(`/quotes/${input.quoteId}`);
    return { ok: true, data: { links, emailWarning } };
  } catch (e) {
    return fail(e);
  }
}

/** Operator read of the full portal history (sends + recipients + acceptances).
 *  Gated quotes:view. */
export async function getQuotePortalOverviewAction(
  quoteId: string
): Promise<ActionResult<QuotePortalOverview>> {
  try {
    const gate = await requireQuotesPermission("view");
    if (!gate.ok) return gate;
    const supabase = await createSupabaseServerClient();
    return { ok: true, data: await getQuotePortalOverview(supabase, quoteId) };
  } catch (e) {
    return fail(e);
  }
}

/** QUOTE-PORTAL-2 item 10 — ADMIN-ONLY hard delete of an acceptance record. The
 *  deletion is permanent and cannot be undone; it is itself audited to
 *  quote_audit_log (who, when, which quote, which signer, when signed). */
export async function deleteAcceptanceAction(input: {
  acceptanceId: string;
}): Promise<ActionResult<{ deleted: true }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const adminName =
      gate.profile.display_name?.trim() ||
      [gate.profile.first_name, gate.profile.last_name].filter(Boolean).join(" ").trim() ||
      gate.profile.email ||
      null;
    const res = await deleteAcceptance({
      acceptanceId: input.acceptanceId,
      adminId: gate.profile.id,
      adminName,
    });
    if (!res.ok) return { ok: false, error: res.error ?? "Delete failed." };
    revalidatePath("/quotes");
    return { ok: true, data: { deleted: true } };
  } catch (e) {
    return fail(e);
  }
}

// QUOTES-3 — Admin-only hard delete of a DRAFT quote. Signature preserved
// (single string arg) so existing callers stay compatible. This is the durable
// guard: it re-reads the quote server-side, so a direct API call can't bypass
// the status/reference checks. Non-drafts keep their normal lifecycle
// transitions; a quote referenced by a project cost center can't be deleted.
export async function deleteQuoteAction(
  id: string
): Promise<ActionResult<{ id: string }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;

    // Source of truth — the DB row, not anything the client passed.
    const quote = await getQuoteById(id);
    if (!quote) return { ok: false, error: "Quote not found" };

    if (quote.status !== "Draft") {
      return {
        ok: false,
        error: `Cannot delete a ${quote.status} quote. Only drafts can be deleted.`,
      };
    }

    // Block if a project sourced a cost center from this quote (0042) — the FK
    // is ON DELETE SET NULL, so the DB wouldn't error, but we don't want to
    // silently sever that provenance link.
    const refs = await listProjectsReferencingQuote(id);
    if (refs.length > 0) {
      return {
        ok: false,
        error: `Cannot delete: this quote is referenced by ${refs.length} project cost center(s).`,
      };
    }

    // Audit BEFORE the row is gone, so the trail survives the hard delete
    // (quote_audit_log is not cascaded — deliberately durable). Best-effort:
    // never let an audit hiccup block the delete the admin asked for.
    try {
      const actor = await resolveAuditActor();
      await logQuoteAuditEvent({
        quoteId: id,
        actorId: actor.id,
        actorName: actor.name,
        eventType: "deleted",
        changes: { before: quote, after: null },
      });
    } catch (auditErr) {
      console.error("[quote_audit_log] delete event logging failed:", auditErr);
    }

    // Hard-delete + attachments cleanup (existing pattern).
    await deleteAttachmentsForEntity("quote", id).catch(() => {});
    const deleted = await deleteQuote(id);
    if (!deleted) return { ok: false, error: "Quote not found" };

    revalidatePath("/quotes");
    return { ok: true, data: { id } };
  } catch (e) {
    return fail(e);
  }
}

// ── AUDIT-1: admin hard-delete of quote history (HARD delete, no audit) ───────
// The History panel is already admin-only client-side; these gate the writes on
// the server too (canonical admin gate, mirrors techs-actions.ts).
// PERM-DB-2 (Jay) — Admin chooses: record the deletion with a reason, or no trace.
export async function deleteQuoteAuditByIdAction(
  id: string,
  how?: unknown
): Promise<ActionResult<{ deleted: boolean }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const parsed = parseAuditDeleteMode(how);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const rows = parsed.mode.mode === "with_reason" ? await snapshotAuditRows("quote_audit_log", "id", id) : [];
    const deleted = await deleteQuoteAuditById(id);
    await recordAuditDeletion({ mode: parsed.mode, table: "quote_audit_log", scope: "one quote history entry", rows });
    return { ok: true, data: { deleted } };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteAllQuoteAuditForQuoteAction(
  quoteId: string,
  how?: unknown
): Promise<ActionResult<{ deleted: number }>> {
  try {
    const gate = await requireAdmin();
    if (!gate.ok) return gate;
    const parsed = parseAuditDeleteMode(how);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const rows = parsed.mode.mode === "with_reason" ? await snapshotAuditRows("quote_audit_log", "quote_id", quoteId) : [];
    const deleted = await deleteAllQuoteAuditForQuote(quoteId);
    await recordAuditDeletion({ mode: parsed.mode, table: "quote_audit_log", scope: `all history for quote ${quoteId}`, rows });
    return { ok: true, data: { deleted } };
  } catch (e) {
    return fail(e);
  }
}

// ── Editable number/date + duplicate (this chunk) ────────────────────────────

async function requireQuotesPermission(
  action: "view" | "edit" | "create"
): Promise<{ ok: true; actorId: string } | { ok: false; error: string }> {
  const me = await getCurrentProfile();
  if (!me) return { ok: false, error: "You're not signed in." };
  if (!(await can("quotes", action))) {
    return { ok: false, error: "forbidden" };
  }
  return { ok: true, actorId: me.id };
}

// A quote number is either the sequential Q-<digits> or any short prefixed
// identifier the admin wants (e.g. INV-2024-1). Deliberately permissive per spec.
function isValidQuoteNumber(n: string): boolean {
  return /^Q-\d+$/.test(n) || /^[A-Z]{1,4}-.+$/.test(n);
}

// DATA-FIX-1 — mint a quote number for a new quote. Called ONCE by the new-quote
// screen when it opens (not by the page's server render, which re-runs on every
// revalidation and used to burn a number each time). Gated on quotes:create.
export async function mintQuoteNumberAction(): Promise<ActionResult<string>> {
  try {
    const gate = await requireQuotesPermission("create");
    if (!gate.ok) return { ok: false, error: "forbidden" };
    return { ok: true, data: await mintQuoteNumber() };
  } catch (e) {
    return fail(e);
  }
}

// Edit a quote's number. Gated on quotes:edit. DATA-FIX-1: a number already used
// by another quote is REFUSED — there is no override. The check sees every quote
// in the business (not only the caller's), and the refusal names no other quote.
export async function updateQuoteNumberAction(input: {
  quoteId: string;
  newNumber: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const gate = await requireQuotesPermission("edit");
    if (!gate.ok) return { ok: false, error: "forbidden" };

    const num = input.newNumber.trim();
    if (!isValidQuoteNumber(num)) {
      return { ok: false, error: "invalid_format" };
    }

    if (await quoteNumberTaken(num, input.quoteId)) {
      return { ok: false, error: "duplicate_exists" };
    }

    // DATA-FIX-3 — the old number is kept on the quote (searchable) and audited.
    const { from } = (await updateQuoteNumber(input.quoteId, num)) ?? { from: null };

    // Best-effort audit — never fail the edit on a log error.
    try {
      const actor = await resolveAuditActor();
      await logQuoteAuditEvent({
        quoteId: input.quoteId,
        actorId: actor.id,
        actorName: actor.name,
        eventType: "renumbered",
        changes: { number: { from, to: num } },
      });
    } catch (logErr) {
      console.error("[quote_audit] number update log failed:", logErr);
    }

    revalidatePath("/quotes");
    revalidatePath(`/quotes/${input.quoteId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// Edit a quote's date (the date shown on the PDF). Gated on quotes:edit.
export async function updateQuoteDateAction(input: {
  quoteId: string;
  newDate: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const gate = await requireQuotesPermission("edit");
    if (!gate.ok) return { ok: false, error: "forbidden" };

    const date = input.newDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      return { ok: false, error: "invalid_date" };
    }

    await updateQuoteDate(input.quoteId, date);

    try {
      const actor = await resolveAuditActor();
      await logQuoteAuditEvent({
        quoteId: input.quoteId,
        actorId: actor.id,
        actorName: actor.name,
        eventType: "updated",
        changes: { quote_date: { from: null, to: date } },
      });
    } catch (logErr) {
      console.error("[quote_audit] date update log failed:", logErr);
    }

    revalidatePath("/quotes");
    revalidatePath(`/quotes/${input.quoteId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

// Duplicate a quote (any status) into a fresh Draft. Gated on quotes:create.
// Deep-clones the data blob, mints a NEW sequential number, resets status/date/
// conversion-intent, and clears per-line committed-stock markers. Attachments
// are intentionally NOT copied (a duplicate starts clean — no double-referenced
// storage objects). The source quote is untouched.
export async function duplicateQuoteAction(
  sourceQuoteId: string
): Promise<
  { ok: true; newQuoteId: string } | { ok: false; error: string }
> {
  try {
    const gate = await requireQuotesPermission("create");
    if (!gate.ok) return { ok: false, error: "forbidden" };

    const src = await getQuoteById(sourceQuoteId);
    if (!src) return { ok: false, error: "Quote not found" };

    const newQuoteId = newId("q");
    const newNumber = await mintQuoteNumber();
    const today = businessDateISO();

    // Deep clone (the Quote is pure JSON) so nested sections/items/schedules are
    // copied by value and the source is never mutated.
    const dup: Quote = JSON.parse(JSON.stringify(src));
    dup.id = newQuoteId;
    dup.number = newNumber;
    dup.status = "Draft";
    dup.createdAt = today;
    dup.quoteDate = today;
    dup.projectId = undefined;
    // Fresh conversion intent (0086 shape: both null). RECUR-2: a copy of a
    // service-contract quote stays a service-contract quote (it carries no project
    // id, and its agreement terms are reusable); it never inherits the contract.
    dup.intendedTargetKind =
      dup.intendedTargetKind === "service_contract" ? "service_contract" : undefined;
    dup.intendedTargetProjectId = undefined;
    dup.contractId = undefined;
    // A fresh Draft carries no revision/closing history.
    dup.rejectionReason = undefined;
    dup.rejectionSource = undefined;
    dup.rejectedAt = undefined;
    dup.rejectedByUser = undefined;
    dup.closingReason = undefined;
    dup.closedAt = undefined;
    dup.closedByUser = undefined;
    // Clear committed-stock / serial snapshots so the copy hasn't "consumed" any
    // inventory (mirrors the list-page duplicate).
    for (const section of dup.sections ?? []) {
      for (const item of section.items ?? []) {
        item.committedStockId = undefined;
        item.serialNumber = undefined;
      }
    }

    const saved = await upsertQuote(dup);

    // Best-effort audit — a "created" event on the new quote noting its source.
    try {
      const actor = await resolveAuditActor();
      await logQuoteAuditEvent({
        quoteId: saved.id,
        actorId: actor.id,
        actorName: actor.name,
        eventType: "created",
        changes: {
          status: { from: null, to: "Draft" },
          duplicated_from: { from: null, to: sourceQuoteId },
        },
      });
    } catch (logErr) {
      console.error("[quote_audit] duplicate create log failed:", logErr);
    }

    revalidatePath("/quotes");
    return { ok: true, newQuoteId: saved.id };
  } catch (e) {
    return fail(e);
  }
}

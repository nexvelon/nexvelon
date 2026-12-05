import "server-only";

// Chunk F-1a — quotes persistence API (plumbing only; no UI cutover yet).
//
// The full Quote object lives in the `data` jsonb column; the top-level columns
// (number / name / client_id / site_id / status / owner_id / total) are a
// derived, queryable mirror for listing/filtering. listQuotes/getQuoteById
// return the assembled Quote straight from `data` so the builder + table can
// consume these unchanged at F-1b cutover.

import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";
import type { Quote, QuoteStatus } from "@/lib/types";

async function db() {
  return createSupabaseServerClient();
}

interface QuoteRow {
  id: string;
  data: Quote;
  // DATA-FIX-3 (0146) — earlier numbers, kept for search. NULL when never renumbered.
  previous_numbers?: string[] | null;
}

// uuid columns reject app strings like "" — coerce non-uuid/empty to null.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function asUuidOrNull(v: string | undefined | null): string | null {
  return v && UUID_RE.test(v) ? v : null;
}

/** The assembled Quote is the stored `data` blob, plus any earlier numbers. */
function toQuote(row: QuoteRow): Quote {
  return row.previous_numbers && row.previous_numbers.length > 0
    ? { ...row.data, previousNumbers: row.previous_numbers }
    : row.data;
}

/** The blob to store: previousNumbers lives in its own column, never in `data`. */
function toBlob(quote: Quote): Quote {
  if (!("previousNumbers" in quote)) return quote;
  const { previousNumbers: _omit, ...rest } = quote;
  void _omit;
  return rest as Quote;
}

export async function listQuotes(): Promise<Quote[]> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .select("id, data, previous_numbers")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`listQuotes: ${error.message}`);
  return ((data ?? []) as QuoteRow[]).map(toQuote);
}

// BUGFIX (quotes) — read-only "Quotes for this site/client" lists on the Site
// and Client detail pages. Filter on the queryable mirror columns (site_id /
// client_id), newest-updated first. Returns a lean view-model (not the whole
// Quote blob) carrying exactly the columns those sections render, plus the row
// `updated_at` (which the Quote blob doesn't hold).
export interface QuoteListItem {
  id: string;
  number: string | null;
  name: string | null;
  status: QuoteStatus;
  total: number | null;
  clientId?: string;
  siteId?: string;
  updatedAt: string | null;
}

interface QuoteListRow {
  id: string;
  data: Quote;
  updated_at: string | null;
}

function toListItem(row: QuoteListRow): QuoteListItem {
  const q = row.data;
  return {
    id: row.id,
    number: q.number ?? null,
    name: q.name ?? null,
    status: q.status,
    total: q.total ?? null,
    clientId: q.clientId,
    siteId: q.siteId,
    updatedAt: row.updated_at,
  };
}

export async function listQuotesForSite(
  siteId: string
): Promise<QuoteListItem[]> {
  const id = asUuidOrNull(siteId);
  if (!id) return [];
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .select("id, data, updated_at")
    .eq("site_id", id)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`listQuotesForSite: ${error.message}`);
  return ((data ?? []) as QuoteListRow[]).map(toListItem);
}

export async function listQuotesForClient(
  clientId: string
): Promise<QuoteListItem[]> {
  const id = asUuidOrNull(clientId);
  if (!id) return [];
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .select("id, data, updated_at")
    .eq("client_id", id)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`listQuotesForClient: ${error.message}`);
  return ((data ?? []) as QuoteListRow[]).map(toListItem);
}

export async function getQuoteById(id: string): Promise<Quote | null> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .select("id, data, previous_numbers")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`getQuoteById: ${error.message}`);
  return data ? toQuote(data as QuoteRow) : null;
}

/**
 * Insert-or-update a quote by id. The whole Quote is stored in `data`; the
 * mirror columns are derived from it. owner_id is stamped from the caller's
 * session. updated_at is maintained by the quotes_set_updated_at trigger.
 */
export async function upsertQuote(quote: Quote): Promise<Quote> {
  const supabase = await db();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // PROJ2-5 — mirror the intended conversion target to indexable columns. Keep
  // them shape-consistent with the 0086 CHECK: change_order requires a project
  // id; anything else stores NULL project id.
  const intendedKind = quote.intendedTargetKind ?? null;
  const intendedProjectId =
    intendedKind === "change_order"
      ? asUuidOrNull(quote.intendedTargetProjectId)
      : null;

  const row = {
    id: quote.id,
    number: quote.number ?? null,
    name: quote.name ?? null,
    client_id: asUuidOrNull(quote.clientId),
    site_id: asUuidOrNull(quote.siteId),
    status: quote.status as QuoteStatus,
    owner_id: user?.id ?? null,
    total: quote.total ?? null,
    intended_target_kind: intendedKind,
    intended_target_project_id: intendedProjectId,
    // 0088 — mirror the operator-editable quote date to a queryable column.
    quote_date: quote.quoteDate ?? null,
    data: toBlob(quote),
  };

  const { data, error } = await supabase
    .from("quotes")
    .upsert(row, { onConflict: "id" })
    .select("id, data")
    .single();
  if (error) throw new Error(`upsertQuote: ${error.message}`);
  return toQuote(data as QuoteRow);
}

// Mint the next sequential quote number (Q-10000, Q-10001, …). Since DATA-FIX-1
// (0144) the RPC takes it from an atomic counter across ALL quotes, so every
// call returns a number no other call gets — even for a rep who sees few quotes.
export async function mintQuoteNumber(): Promise<string> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("next_sequential_quote_number");
  if (error) throw new Error(`mintQuoteNumber: ${error.message}`);
  return String(data);
}

/**
 * DATA-FIX-1 — is `number` already used by another quote (≠ excludeId)?
 * Checked ACROSS THE BUSINESS by a SECURITY DEFINER function (0144): a plain
 * select is filtered by row security, so a rep would only see their own quotes
 * and miss a clash with anyone else's. Returns a yes/no only — never the other
 * quote's id, which the caller may not be allowed to see.
 */
export async function quoteNumberTaken(
  number: string,
  excludeId: string
): Promise<boolean> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("nx_quote_number_taken", {
    p_number: number,
    p_exclude_id: excludeId,
  });
  if (error) throw new Error(`quoteNumberTaken: ${error.message}`);
  return data === true;
}

// Targeted field updates. These patch the jsonb `data` blob (source of truth)
// AND the mirror column, but DELIBERATELY do not go through upsertQuote — which
// re-stamps owner_id from the session and would reassign ownership on an edit.
/**
 * Renumber a quote. DATA-FIX-3 — the number it had is kept in previous_numbers
 * (searchable), and returned so the caller can audit from → to.
 */
export async function updateQuoteNumber(
  id: string,
  newNumber: string
): Promise<{ from: string | null }> {
  const supabase = await db();
  const q = await getQuoteById(id);
  if (!q) throw new Error("Quote not found");
  const from = q.number || null;
  const previous = q.previousNumbers ?? [];
  const previous_numbers =
    from && from !== newNumber && !previous.includes(from) ? [...previous, from] : previous;
  const { error } = await supabase
    .from("quotes")
    .update({
      number: newNumber,
      data: toBlob({ ...q, number: newNumber }),
      previous_numbers: previous_numbers.length > 0 ? previous_numbers : null,
    })
    .eq("id", id);
  if (error) throw new Error(`updateQuoteNumber: ${error.message}`);
  return { from };
}

export async function updateQuoteDate(
  id: string,
  newDate: string
): Promise<void> {
  const supabase = await db();
  const q = await getQuoteById(id);
  if (!q) throw new Error("Quote not found");
  const { error } = await supabase
    .from("quotes")
    .update({ quote_date: newDate, data: toBlob({ ...q, quoteDate: newDate }) })
    .eq("id", id);
  if (error) throw new Error(`updateQuoteDate: ${error.message}`);
}

// Report — every quote number shared by 2+ quotes, with the clashing quotes.
export interface DuplicateNumberQuote {
  id: string;
  name: string | null;
  status: string;
  created_at: string;
  clientName: string | null;
  siteName: string | null;
}
export interface DuplicateNumberGroup {
  number: string;
  quotes: DuplicateNumberQuote[];
}

export async function listDuplicateNumberGroups(): Promise<
  DuplicateNumberGroup[]
> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .select(
      "id, number, name, status, created_at, client:clients(name), site:sites(name)"
    )
    .not("number", "is", null)
    .order("number", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(`listDuplicateNumberGroups: ${error.message}`);

  type Row = {
    id: string;
    number: string;
    name: string | null;
    status: string;
    created_at: string;
    client: { name: string } | null;
    site: { name: string } | null;
  };
  const byNumber = new Map<string, DuplicateNumberQuote[]>();
  for (const r of (data ?? []) as unknown as Row[]) {
    const list = byNumber.get(r.number) ?? [];
    list.push({
      id: r.id,
      name: r.name,
      status: r.status,
      created_at: r.created_at,
      clientName: r.client?.name ?? null,
      siteName: r.site?.name ?? null,
    });
    byNumber.set(r.number, list);
  }
  return [...byNumber.entries()]
    .filter(([, quotes]) => quotes.length > 1)
    .map(([number, quotes]) => ({ number, quotes }))
    .sort((a, b) => b.quotes.length - a.quotes.length || a.number.localeCompare(b.number));
}

export async function deleteQuote(id: string): Promise<boolean> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("quotes")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`deleteQuote: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

// QUOTES-3 — project cost centers that were sourced from this quote
// (0042_cost_center_source_quote: project_cost_centers.source_quote_id). Used as
// a delete guard so we never sever a project's link back to its origin quote.
export async function listProjectsReferencingQuote(
  quoteId: string
): Promise<{ id: string }[]> {
  const supabase = await db();
  const { data, error } = await supabase
    .from("project_cost_centers")
    .select("id")
    .eq("source_quote_id", quoteId);
  if (error)
    throw new Error(`listProjectsReferencingQuote: ${error.message}`);
  return (data ?? []) as { id: string }[];
}

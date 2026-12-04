// DATA-FIX-1 — two quotes can't get the same number.
//   • the generator (0144): an atomic SECURITY DEFINER counter across ALL quotes —
//     proven against the real database in a rolled-back dry run (see the doc);
//     here we guard the migration text so it can't silently regress;
//   • the save path: on create a number already in use is replaced by a fresh one;
//     on update the stored number wins (only the renumber action changes it);
//   • purchase_orders.po_number gets UNIQUE (clean, 0 rows); quotes.number does NOT
//     yet — two pairs share a number until Jay resolves them;
//   • nothing in 0144 renumbers, deletes or backfills a quote.

import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  prior: null as Record<string, unknown> | null,
  taken: new Set<string>(),
  minted: 0,
  upsertQuote: vi.fn(async (q: unknown) => q),
}));

vi.mock("@/lib/api/quotes", () => ({
  quoteNumberTaken: async (n: string) => h.taken.has(n),
  mintQuoteNumber: async () => `Q-${260723 + h.minted++}`,
  getQuoteById: async () => h.prior,
  upsertQuote: h.upsertQuote,
  listQuotes: vi.fn(),
  listProjectsReferencingQuote: vi.fn(),
  deleteQuote: vi.fn(),
}));
vi.mock("@/lib/api/projects", () => ({ getProjectRow: async () => null }));
vi.mock("@/lib/auth/profile", () => ({
  getCurrentProfile: async () => ({ id: "u1", role: "Admin", status: "Active", email: "u1@x.co" }),
}));
vi.mock("@/lib/api/quote-audit", () => ({
  logQuoteAuditEvent: vi.fn(async () => {}),
  getQuoteAuditEvents: vi.fn(),
  deleteQuoteAuditById: vi.fn(),
  deleteAllQuoteAuditForQuote: vi.fn(),
}));
vi.mock("@/lib/api/clients", () => ({ getClients: vi.fn(), getSitesByClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1", email: "u1@x.co" } } }) },
  }),
}));
vi.mock("@/app/(app)/attachments/actions", () => ({ deleteAttachmentsForEntity: vi.fn() }));
vi.mock("@/lib/quote-audit-diff", () => ({ diffQuote: () => [] }));
vi.mock("@/lib/quotes/picker-adapters", () => ({ adaptClient: vi.fn(), adaptSite: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { upsertQuoteAction } from "@/app/(app)/quotes/actions";
import type { Quote } from "@/lib/types";

const quote = (over: Partial<Quote> = {}): Quote =>
  ({ id: "q-new", number: "Q-260720", clientId: "c1", siteId: "s1", status: "Draft", total: 0, ...over }) as unknown as Quote;
const saved = () => h.upsertQuote.mock.calls.at(-1)?.[0] as Quote;
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

beforeEach(() => {
  h.prior = null;
  h.taken = new Set();
  h.minted = 0;
  h.upsertQuote.mockClear();
});

describe("the save path never writes a second copy of a number", () => {
  it("the ghost-twin case: a NEW quote arriving with a number already in use gets a fresh one", async () => {
    h.taken.add("Q-260720");
    const res = await upsertQuoteAction(quote({ number: "Q-260720" }));
    expect(res.ok).toBe(true);
    expect(saved().number).toBe("Q-260723");
  });

  it("two creates with the same number end up with two different numbers", async () => {
    await upsertQuoteAction(quote({ id: "q-a", number: "Q-260730" }));
    h.taken.add(saved().number);
    await upsertQuoteAction(quote({ id: "q-b", number: "Q-260730" }));
    const numbers = h.upsertQuote.mock.calls.map((c) => (c[0] as Quote).number);
    expect(new Set(numbers).size).toBe(2);
  });

  it("a new quote with a free number keeps it", async () => {
    await upsertQuoteAction(quote({ number: "Q-260799" }));
    expect(saved().number).toBe("Q-260799");
  });

  it("a new quote with no number gets one minted (the list's Duplicate button)", async () => {
    await upsertQuoteAction(quote({ number: "" }));
    expect(saved().number).toBe("Q-260723");
  });

  it("an existing quote keeps its stored number — an ordinary save can't change it", async () => {
    h.prior = quote({ id: "q1", number: "Q-260715" }) as unknown as Record<string, unknown>;
    await upsertQuoteAction(quote({ id: "q1", number: "Q-260719" }));
    expect(saved().number).toBe("Q-260715");
    expect(h.minted).toBe(0);
  });
});

describe("the new-quote screen mints once and builds the quote once", () => {
  it("the page's server render no longer mints a number (it re-runs on every autosave)", () => {
    expect(read("app/(app)/quotes/new/page.tsx")).not.toMatch(/mintQuoteNumber\s*\(/);
  });

  it("the client builds the new quote once (a ref), not in a useMemo keyed on props", () => {
    const src = read("app/(app)/quotes/new/NewQuotePageClient.tsx");
    expect(src).not.toMatch(/useMemo\s*[<(]/);
    expect(src).toContain("initialRef.current = buildNewQuote(");
  });
});

describe("migration 0144", () => {
  const sql = read("supabase/migrations/0144_data_fix1_quote_numbers.sql");
  const body = sql.slice(0, sql.indexOf("-- ── Reverse"));

  it("the generator is an atomic SECURITY DEFINER counter", () => {
    const fn = body.slice(body.indexOf("FUNCTION public.next_sequential_quote_number()"));
    expect(fn.slice(0, fn.indexOf("END $$;"))).toMatch(/SECURITY DEFINER[\s\S]*UPDATE public\.quote_number_counter[\s\S]*RETURNING last_num/);
  });

  it("the taken check reads across the business (SECURITY DEFINER) and returns only a yes/no", () => {
    expect(body).toMatch(/nx_quote_number_taken\(p_number text, p_exclude_id text\)\s*RETURNS boolean[^$]*SECURITY DEFINER/);
  });

  it("PO numbers get UNIQUE; quote numbers do not yet (two pairs still share one)", () => {
    expect(body).toContain("ADD CONSTRAINT purchase_orders_po_number_key UNIQUE (po_number)");
    expect(body).not.toMatch(/ALTER TABLE public\.quotes/i);
  });

  it("nothing is renumbered, deleted or backfilled", () => {
    expect(body).not.toMatch(/UPDATE\s+public\.quotes/i);
    expect(body).not.toMatch(/DELETE\s+FROM/i);
    expect(body).not.toMatch(/ADD COLUMN/i);
  });
});

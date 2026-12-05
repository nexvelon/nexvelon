// DATA-FIX-3 — renumber the two empty duplicates, keep old numbers searchable, lock
// quote numbers. The database side (unique refusal, the other nine rows unchanged,
// count unchanged) was proven on the live database before and after applying 0146;
// see docs/DATA_FIX_3_RENUMBER_AND_LOCK.md. Here: the app side and migration guards.

import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.order = async () => ({ data: h.row ? [h.row] : [], error: null });
      c.maybeSingle = async () => ({ data: h.row, error: null });
      c.update = (u: Record<string, unknown>) => {
        h.updates.push(u);
        return { eq: async () => ({ error: null }) };
      };
      return c;
    },
  }),
}));

import { getQuoteById, listQuotes, updateQuoteNumber } from "@/lib/api/quotes";
import { quoteMatchesSearch } from "@/lib/quote-helpers";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

beforeEach(() => {
  h.row = null;
  h.updates = [];
});

describe("an old number finds the renumbered quote", () => {
  const renumbered = { number: "Q-260723", previousNumbers: ["Q-260720"] };

  it("searching the old number matches", () => {
    expect(quoteMatchesSearch(renumbered, "Q-260720")).toBe(true);
    expect(quoteMatchesSearch(renumbered, "q-260720")).toBe(true); // case-insensitive
    expect(quoteMatchesSearch(renumbered, "260720")).toBe(true);
  });

  it("the new number and extra text still match; unrelated numbers don't", () => {
    expect(quoteMatchesSearch(renumbered, "Q-260723")).toBe(true);
    expect(quoteMatchesSearch(renumbered, "excelligent", ["Excelligent Care"])).toBe(true);
    expect(quoteMatchesSearch(renumbered, "Q-260721")).toBe(false);
    expect(quoteMatchesSearch({ number: "Q-260720" }, "Q-260723")).toBe(false);
  });

  it("the quotes list, the global search and its palette all use the old numbers", () => {
    expect(read("app/(app)/quotes/QuotesView.tsx")).toContain("quoteMatchesSearch(q, search,");
    const gs = read("components/layout/GlobalSearch.tsx");
    expect(gs).toContain("quoteMatchesSearch(qt, q, [qt.name])");
    // cmdk filters items by `value`, so the old numbers must be in it too.
    expect(gs).toContain('(qt.previousNumbers ?? []).join(" ")');
  });
});

describe("the previous-number field", () => {
  it("is read from its own column onto the quote", async () => {
    h.row = { id: "q1", data: { id: "q1", number: "Q-260723" }, previous_numbers: ["Q-260720"] };
    expect((await getQuoteById("q1"))?.previousNumbers).toEqual(["Q-260720"]);
    expect((await listQuotes())[0].previousNumbers).toEqual(["Q-260720"]);
  });

  it("a quote never renumbered carries no field (its blob is returned unchanged)", async () => {
    const data = { id: "q2", number: "Q-260721" };
    h.row = { id: "q2", data, previous_numbers: null };
    expect(await getQuoteById("q2")).toBe(data);
  });

  it("renumbering keeps the old number, returns it for the audit, and never writes it into the blob", async () => {
    h.row = { id: "q1", data: { id: "q1", number: "Q-260723" }, previous_numbers: ["Q-260720"] };
    const res = await updateQuoteNumber("q1", "Q-260800");
    expect(res).toEqual({ from: "Q-260723" });
    const u = h.updates[0] as { number: string; previous_numbers: string[]; data: Record<string, unknown> };
    expect(u.number).toBe("Q-260800");
    expect(u.previous_numbers).toEqual(["Q-260720", "Q-260723"]);
    expect(u.data.number).toBe("Q-260800");
    expect("previousNumbers" in u.data).toBe(false);
  });
});

describe("the history shows a renumber with its reason", () => {
  it("QuoteHistoryPanel describes 'renumbered' events", () => {
    const src = read("components/modules/quotes/builder/QuoteHistoryPanel.tsx");
    expect(src).toContain('ev.event_type === "renumbered"');
    expect(src).toContain("Renumbered ${c.number?.from");
  });

  it("the renumber action audits from → to (it used to write from: null)", () => {
    const src = read("app/(app)/quotes/actions.ts");
    expect(src).toContain('eventType: "renumbered",\n        changes: { number: { from, to: num } },');
  });
});

describe("migration 0146", () => {
  const sql = read("supabase/migrations/0146_data_fix3_renumber_and_lock.sql");
  const body = sql.slice(0, sql.indexOf("-- ── Reverse"));

  it("renumbers exactly the two empty duplicates, from the live generator", () => {
    expect(body).toContain("(VALUES (1, 'q-0gahmivm', 'Q-260720'), (2, 'q-plpmneen', 'Q-260722'))");
    expect(body).toContain("v_new := public.next_sequential_quote_number();");
    expect(body.match(/UPDATE public\.quotes/g)).toHaveLength(1);
    expect(body).toContain("WHERE id = r.dup_id;");
    expect(body).toContain("IF v_n <> 1 THEN RAISE EXCEPTION 'DATA-FIX-3: renumber of % touched % rows'");
  });

  it("refuses to run unless each row is the empty duplicate and the real quote keeps the number", () => {
    expect(body).toContain("q.total = 0");
    expect(body).toContain("coalesce(q.data->>'name', '') = ''");
    expect(body).toContain("('q-0gahmivm', 'Q-260720', 'q-dk574gr4')");
    expect(body).toContain("('q-plpmneen', 'Q-260722', 'q-1q4z25q2')");
  });

  it("audits each renumber with the reason", () => {
    expect(body).toContain("'empty duplicate created by the pre-DATA-FIX-1 save bug'");
    expect(body).toMatch(/INSERT INTO public\.quote_audit_log[\s\S]*'renumbered'[\s\S]*'from', r\.num, 'to', v_new/);
  });

  it("locks quote numbers and deletes nothing", () => {
    expect(body).toContain("ADD CONSTRAINT quotes_number_key UNIQUE (number);");
    expect(body).not.toMatch(/DELETE\s+FROM/i);
    expect(body).toMatch(/ADD COLUMN IF NOT EXISTS previous_numbers text\[\];/);
  });
});

// DATA-FIX-1 — the ghost twin. Each autosave revalidates /quotes, which re-renders
// /quotes/new and hands NewQuotePageClient fresh props. It used to rebuild the new
// quote (new id) on that re-render while the builder kept the old number, so the
// next autosave inserted a SECOND row with the SAME number. Now: one mint, one id.

import { describe, it, expect, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  seen: [] as { id: string; number: string }[],
  mints: 0,
}));

vi.mock("@/components/modules/quotes/builder/QuoteBuilder", () => ({
  QuoteBuilder: ({ initial }: { initial: { id: string; number: string } }) => {
    h.seen.push({ id: initial.id, number: initial.number });
    return null;
  },
}));
vi.mock("@/lib/quote-store", () => ({ useQuotesLoaded: () => true }));
vi.mock("@/app/(app)/quotes/actions", () => ({
  mintQuoteNumberAction: async () => ({ ok: true, data: `Q-${260723 + h.mints++}` }),
}));

import { NewQuotePageClient } from "@/app/(app)/quotes/new/NewQuotePageClient";

const props = (n: number) => ({
  clients: [],
  sitesByClient: {},
  owner: { id: "u1", name: `Owner ${n}` } as never,
  classifications: [],
  defaultTermsByTemplate: {} as never,
});

describe("new-quote screen across server re-renders", () => {
  it("keeps one quote id and one number, and mints once", async () => {
    const { rerender } = render(<NewQuotePageClient {...props(1)} />);
    await waitFor(() => expect(h.seen.length).toBeGreaterThan(0));
    rerender(<NewQuotePageClient {...props(2)} />); // revalidation → fresh props
    rerender(<NewQuotePageClient {...props(3)} />);
    expect(new Set(h.seen.map((s) => s.id)).size).toBe(1);
    expect(new Set(h.seen.map((s) => s.number))).toEqual(new Set(["Q-260723"]));
    expect(h.mints).toBe(1);
  });
});

// PERM-GRANULAR-1 — the two urgent holes found while mapping the permission surface.
//
// U2: server pages handed raw quotes (every line's cost, margin, lot cost and the
//     internal notes) to client components. They must go through
//     redactQuotesForCaller, exactly like listQuotesAction. (The /quotes page was the
//     only one: the client and site pages already get a trimmed list item.)
// U1: hard_delete_client / hard_delete_site were executable by any signed-in user.
//     Migration 0150 revokes them from everyone but service_role.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Quote } from "@/lib/types";

const h = vi.hoisted(() => ({
  margin: false,
  internal: false,
  throwOnResolve: false,
  quotes: [] as unknown[],
}));

vi.mock("@/lib/permissions/resolve", () => ({
  adaptDbRole: (r: string) => r,
  can: async (resource: string, action: string) => {
    if (h.throwOnResolve) throw new Error("permission backend down");
    if (resource === "quotes" && action === "viewMargin") return h.margin;
    if (resource === "quotes" && action === "viewInternal") return h.internal;
    return false;
  },
}));

// The /quotes page's data sources.
vi.mock("@/lib/api/quotes", () => ({ listQuotes: async () => structuredClone(h.quotes) }));
vi.mock("@/lib/api/clients", () => ({ getClients: async () => [], listSites: async () => [] }));
vi.mock("@/lib/api/users", () => ({ listVisibleProfilesAdmin: async () => [] }));
vi.mock("@/lib/api/projects", () => ({ listProjects: async () => [] }));
vi.mock("@/app/(app)/quotes/QuotesView", () => ({ QuotesView: () => null }));

function quote(): Quote {
  return {
    id: "q1",
    number: "2601010900",
    clientId: "c1",
    status: "Draft",
    createdAt: "2026-01-01",
    expiresAt: "2026-02-01",
    ownerId: "u1",
    items: [],
    sections: [
      {
        id: "s1",
        name: "Equipment",
        items: [
          { id: "li1", type: "product", description: "Camera", name: "", qty: 2, unitCost: 90, margin: 40, unitPrice: 150 },
          {
            id: "li2",
            type: "labor",
            description: "Install",
            name: "",
            qty: 4,
            unitCost: 50,
            margin: 30,
            unitPrice: 72,
            labour: { hours: 4, sellRate: 72, techName: "Jordan T." },
          },
        ],
      },
    ],
    internalNotes: "Hold firm at 38%.",
    subtotal: 588,
    tax: 0,
    total: 588,
  };
}

beforeEach(() => {
  h.margin = false;
  h.internal = false;
  h.throwOnResolve = false;
  h.quotes = [quote()];
});

async function quotesPagePayload(): Promise<Quote[]> {
  const { default: QuotesPage } = await import("@/app/(app)/quotes/page");
  const el = (await QuotesPage()) as { props: { quotes: Quote[] } };
  return el.props.quotes;
}

describe("U2 — the /quotes page payload", () => {
  it("a caller without viewMargin / viewInternal gets cost, margin and internal notes ABSENT (null), never zero", async () => {
    const [q] = await quotesPagePayload();
    const [l1, l2] = q.sections![0].items;
    expect(l1.unitCost).toBeNull();
    expect(l1.margin).toBeNull();
    expect(l2.unitCost).toBeNull();
    expect(l2.margin).toBeNull();
    expect(l2.labour?.techName).toBeUndefined();
    expect(q.internalNotes).toBeUndefined();
    // Selling price, quantities and totals are not cost-derived: kept.
    expect(l1.unitPrice).toBe(150);
    expect(l1.qty).toBe(2);
    expect(q.total).toBe(588);
    // Nothing gated survives anywhere in the serialised payload.
    const wire = JSON.stringify(q);
    expect(wire).not.toContain("Hold firm");
    expect(wire).not.toContain("Jordan T.");
  });

  it("a caller with both flags gets the real values", async () => {
    h.margin = true;
    h.internal = true;
    const [q] = await quotesPagePayload();
    expect(q.sections![0].items[0].unitCost).toBe(90);
    expect(q.sections![0].items[0].margin).toBe(40);
    expect(q.internalNotes).toBe("Hold firm at 38%.");
  });

  it("fails closed: if the gates can't be resolved, everything gated is redacted", async () => {
    h.margin = true;
    h.internal = true;
    h.throwOnResolve = true;
    const [q] = await quotesPagePayload();
    expect(q.sections![0].items[0].unitCost).toBeNull();
    expect(q.internalNotes).toBeUndefined();
  });
});

// ── Guard: no server page may hand raw quotes to the browser ────────────────
const ROOT = join(__dirname, "..", "..");
function pages(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...pages(p));
    else if (name === "page.tsx") out.push(p);
  }
  return out;
}

// Readers that return the FULL quote (with cost / margin / internal notes).
// listQuotesForClient / listQuotesForSite are not here: they return QuoteListItem,
// trimmed on the server to id, number, name, status, total, client, site, date.
const FULL_QUOTE_READ = /\b(listQuotes|getQuoteById)\(/;

// Pages that read a full quote but pass on only fields that are never gated. Each
// entry says which fields, so a reviewer can see why it's safe.
const SAFE_READERS: Record<string, string> = {
  "app/(app)/projects/[id]/jobs/[jobId]/page.tsx": "source quote: id, number, name, status, total only",
};

describe("U2 — every server page that reads quotes redacts them", () => {
  const readers = pages(join(ROOT, "app"))
    .map((p) => ({ rel: p.slice(ROOT.length + 1), src: readFileSync(p, "utf8") }))
    .filter(({ src }) => FULL_QUOTE_READ.test(src));

  it("finds the known readers (the guard is looking in the right place)", () => {
    const rels = readers.map((r) => r.rel);
    expect(rels).toEqual(
      expect.arrayContaining(["app/(app)/quotes/page.tsx", "app/(app)/projects/[id]/jobs/[jobId]/page.tsx"])
    );
  });

  it("the /quotes page redacts", () => {
    const src = readFileSync(join(ROOT, "app/(app)/quotes/page.tsx"), "utf8");
    expect(src).toMatch(/listQuotes\(\)\.then\(redactQuotesForCaller\)/);
  });

  it("the client and site pages get only the trimmed list item (no gated field to leak)", async () => {
    const src = readFileSync(join(ROOT, "lib/api/quotes.ts"), "utf8");
    const item = src.slice(src.indexOf("export interface QuoteListItem"), src.indexOf("interface QuoteListRow"));
    expect(item).not.toMatch(/sections|unitCost|margin|internalNotes|items/);
  });

  it("no other page reads quotes without redacting (or a documented safe-fields reason)", () => {
    const offenders = readers
      .filter((r) => !r.src.includes("redactQuotesForCaller") && !(r.rel in SAFE_READERS))
      .map((r) => r.rel);
    expect(offenders).toEqual([]);
  });
});

// ── U1: migration 0150 ───────────────────────────────────────────────────────
describe("U1 — hard-delete functions are service-role only", () => {
  const sql = readFileSync(join(ROOT, "supabase/migrations/0150_revoke_hard_delete_from_users.sql"), "utf8");

  it.each(["hard_delete_client", "hard_delete_site"])("%s is revoked from PUBLIC, anon and authenticated", (fn) => {
    expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\(uuid\\)\\s+FROM PUBLIC, anon, authenticated;`));
    expect(sql).toMatch(new RegExp(`GRANT\\s+EXECUTE ON FUNCTION public\\.${fn}\\(uuid\\)\\s+TO service_role;`));
  });

  it("asserts its own result and writes no rows", () => {
    expect(sql).toContain("RAISE EXCEPTION '0150: a signed-in or anonymous user can still execute");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE FROM|ALTER TABLE)\b/);
  });

  it("the app still calls them only through the service-role client", () => {
    const src = readFileSync(join(ROOT, "app/(app)/clients/actions.ts"), "utf8");
    const calls = src.match(/(\w+)\.rpc\("hard_delete_(client|site)"/g) ?? [];
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.startsWith("admin.rpc")).toBe(true);
  });
});

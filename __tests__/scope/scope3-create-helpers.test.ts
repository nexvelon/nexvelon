// SCOPE-3 — the database helpers behind "add client" / "add site".
//   • codes come from nx_next_client_code / nx_next_site_code, which count across ALL
//     clients/sites (a session MAX+1 only saw the rep's own, and client_code is UNIQUE);
//   • a site is inserted WITHOUT returning and then read back: a rep only sees a site
//     once the trigger has given it to them, which happens after the insert.

import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain = (table: string) => {
      const c: Record<string, unknown> = {};
      c.select = (cols: string) => { h.calls.push(["select", table, cols]); return c; };
      c.eq = (col: string, v: unknown) => { h.calls.push(["eq", table, col, v]); return c; };
      c.single = async () =>
        table === "clients"
          ? { data: { id: "c-new", client_code: "C-IS-2026-0005" }, error: null }
          : { data: { id: "read-back", name: "Rep site" }, error: null };
      c.insert = (row: unknown) => {
        h.calls.push(["insert", table, row]);
        // A site insert is awaited directly (no .select()) → returns { error }.
        return Object.assign(Promise.resolve({ error: null }), c);
      };
      return c;
    };
    return {
      from: (t: string) => chain(t),
      rpc: async (fn: string, args: unknown) => {
        h.calls.push(["rpc", fn, args]);
        return { data: fn === "nx_next_client_code" ? "C-IS-2026-0005" : "S-C-IS-2026-0005-001", error: null };
      },
    };
  },
}));

import { createClient, createSite } from "@/lib/api/clients";

beforeEach(() => { h.calls = []; });

describe("createClient", () => {
  it("takes its code from the business-wide counter function", async () => {
    await createClient({ name: "Rep Co", default_opco: "integrated_solutions" } as never);
    expect(h.calls).toContainEqual(["rpc", "nx_next_client_code", { p_prefix: `C-IS-${new Date().getFullYear()}-` }]);
    const ins = h.calls.find((c) => c[0] === "insert") as unknown[];
    expect((ins[2] as { client_code: string }).client_code).toBe("C-IS-2026-0005");
  });

  it("SCOPE-4: inserts without returning, then reads the client back by its id", async () => {
    await createClient({ name: "Rep Co", created_by: "rep-1" } as never);
    const ins = h.calls.find((c) => c[0] === "insert" && c[1] === "clients") as unknown[];
    const row = ins[2] as { id: string; created_by: string };
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    const after = h.calls.slice(h.calls.indexOf(ins));
    expect(after[1]).toEqual(["select", "clients", "*"]);
    expect(after[2]).toEqual(["eq", "clients", "id", row.id]);
  });
});

describe("createSite", () => {
  it("inserts without returning, then reads the site back by its id", async () => {
    const site = await createSite({ client_id: "c-new", name: "Rep site", created_by: "rep-1" } as never);
    expect(h.calls).toContainEqual(["rpc", "nx_next_site_code", { p_prefix: "S-C-IS-2026-0005-" }]);
    const ins = h.calls.find((c) => c[0] === "insert" && c[1] === "sites") as unknown[];
    const row = ins[2] as { id: string; created_by: string; site_code: string };
    expect(row.created_by).toBe("rep-1");
    expect(row.site_code).toBe("S-C-IS-2026-0005-001");
    // No select chained onto the insert; the read-back filters on the id we chose.
    const after = h.calls.slice(h.calls.indexOf(ins));
    expect(after[1]).toEqual(["select", "sites", "*"]);
    expect(after[2]).toEqual(["eq", "sites", "id", row.id]);
    expect(site.id).toBe("read-back");
  });
});

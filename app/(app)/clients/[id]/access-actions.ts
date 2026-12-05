"use server";

// SCOPE-4 — "Who can see this client": Admin-only grant / removal of a client to a
// person or a role. The grant mechanism is shared with service contracts
// (lib/scope/record-grants.ts); each change writes a §5 activity row on the client
// (changes.client_access { from, to }).
//
// A client is visible through a client grant OR any site under it the person holds,
// so the list also reports, per row, the sites that would still show it — Jay
// shouldn't have to work out why a removal appears to do nothing (§2.8).
//
// The database refuses a non-Admin write to client_assignments regardless (0147);
// requireAdmin here is the friendly refusal, not the only one.

import { revalidatePath } from "next/cache";
import type { Role } from "@/lib/types";
import type { Entry } from "@/lib/scope/site-access-picker";
import { seenThroughSitesOnly, siteReachNote, type SiteGrant } from "@/lib/scope/client-access";
import {
  grantRecordAccess,
  listRecordGrants,
  personLabel,
  revokeRecordAccess,
  type RecordGrantConfig,
} from "@/lib/scope/record-grants";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const CLIENT_GRANTS: RecordGrantConfig = {
  table: "client_assignments",
  fk: "client_id",
  recordTable: "clients",
  labelColumn: "name",
  thing: "client",
  entityType: "client",
  changesKey: "client_access",
  path: (id) => `/clients/${id}`,
};

interface ClientAccessRow {
  id: string;
  userId: string | null;
  role: Role | null;
  label: string;
  createdAt: string;
  /** e.g. "also sees this client through 2 assigned sites"; null when removing really removes. */
  siteNote: string | null;
}

export interface ClientAccessData {
  rows: ClientAccessRow[];
  users: { id: string; label: string; role: string; roleLabel: string }[];
  roles: { value: Role; label: string; count: number }[];
  /** Active people who see this client only through its sites (no client grant). */
  throughSitesOnly: { id: string; label: string; sites: number }[];
  /** Who entered the client — a record only; it grants nothing. */
  createdBy: { label: string; at: string } | null;
}

export async function listClientAccessAction(clientId: string): Promise<Result<ClientAccessData>> {
  const base = await listRecordGrants(CLIENT_GRANTS, clientId);
  if (!base.ok) return { ok: false, error: base.error };
  const { supabase } = base;
  const [{ data: client, error: cErr }, { data: sites, error: sErr }] = await Promise.all([
    supabase.from("clients").select("created_by, created_at").eq("id", clientId).maybeSingle(),
    supabase.from("sites").select("id").eq("client_id", clientId),
  ]);
  if (cErr || sErr) return { ok: false, error: "Couldn't load who can see this client." };

  const siteIds = (sites ?? []).map((s) => s.id as string);
  let siteGrants: SiteGrant[] = [];
  if (siteIds.length > 0) {
    const { data: sg, error: sgErr } = await supabase
      .from("site_assignments")
      .select("site_id, user_id, role")
      .in("site_id", siteIds);
    if (sgErr) return { ok: false, error: "Couldn't load who can see this client." };
    siteGrants = (sg ?? []).map((g) => ({ siteId: g.site_id as string, userId: (g.user_id as string) ?? null, role: (g.role as string) ?? null }));
  }

  const creator = client?.created_by ? base.all.find((p) => p.id === client.created_by) : null;
  return {
    ok: true,
    data: {
      rows: base.rows.map((r) => ({ ...r, role: (r.role as Role) ?? null, siteNote: siteReachNote(r, siteGrants, base.active) })),
      users: base.users,
      roles: base.roles as ClientAccessData["roles"],
      throughSitesOnly: seenThroughSitesOnly(base.active, base.rows, siteGrants),
      createdBy: client?.created_by
        ? { label: creator ? personLabel(creator) : "A user who no longer exists", at: client.created_at as string }
        : null,
    },
  };
}

export async function grantClientAccessManyAction(input: {
  clientId: string;
  entries: Entry[];
}): Promise<Result<{ granted: number }>> {
  return grantRecordAccess(CLIENT_GRANTS, input.clientId, input.entries, revalidatePath);
}

export async function revokeClientAccessAction(input: { clientId: string; assignmentId: string }): Promise<Result<null>> {
  return revokeRecordAccess(CLIENT_GRANTS, input.clientId, input.assignmentId, revalidatePath);
}

"use client";

// SCOPE-4 — "Who can see this client". Admin-only (the page renders it only for an
// Active Admin; the actions and the database re-check). Same control as "Who can see
// this site" (SCOPE-1B): pick several people and roles, chips, grant once (all or
// nothing, one audit row each), already-granted shown as such, Remove per row.
//
// What's different for a client: a person also sees it through any site under it
// they hold. So a row says when removing it won't take the client away, and people
// who see it only through its sites are listed underneath (§2.8). Who entered the
// client is shown as a record — it grants nothing.

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PickerChip, PickerList, PickerSearch } from "@/components/pickers/PickerParts";
import { AccessOptionGroup } from "@/components/scope/AccessOptionGroup";
import {
  grantClientAccessManyAction,
  listClientAccessAction,
  revokeClientAccessAction,
  type ClientAccessData,
} from "@/app/(app)/clients/[id]/access-actions";
import { buildOptions, coveredByRole, entryKey, peopleCount, type Entry } from "@/lib/scope/site-access-picker";
import { throughSites } from "@/lib/scope/client-access";

function formatDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
}

export function ClientAccessSection({ clientId }: { clientId: string }) {
  const [data, setData] = useState<ClientAccessData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Entry[]>([]);
  const [search, setSearch] = useState("");
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await listClientAccessAction(clientId);
    if (res.ok) {
      setData(res.data);
      setLoadError(null);
    } else setLoadError(res.error);
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  const granted = useMemo(
    () => (data?.rows ?? []).map((r) => ({ userId: r.userId, role: r.role as string | null })),
    [data]
  );
  const options = useMemo(
    () => (data ? buildOptions({ users: data.users, roles: data.roles, granted, selected, search }) : { people: [], roles: [] }),
    [data, granted, selected, search]
  );

  const toggle = (e: Entry) =>
    setSelected((s) => (s.some((x) => entryKey(x) === entryKey(e)) ? s.filter((x) => entryKey(x) !== entryKey(e)) : [...s, e]));

  const chipFor = (e: Entry) => {
    if (!data) return { label: e.id, note: null as string | null };
    if (e.kind === "role") {
      const r = data.roles.find((x) => x.value === e.id);
      return { label: `Everyone with the ${r?.label ?? e.id} role`, note: null };
    }
    const u = data.users.find((x) => x.id === e.id);
    const cov = u ? coveredByRole(u, granted, selected) : null;
    return { label: u?.label ?? e.id, note: cov ? `already covered by the ${cov.label} role` : null };
  };

  const grant = () => {
    if (selected.length === 0) return;
    start(async () => {
      const res = await grantClientAccessManyAction({ clientId, entries: selected });
      if (!res.ok) toast.error("Access not granted", { description: res.error });
      else {
        toast.success(res.data.granted === 1 ? "Access granted" : `Access granted to ${res.data.granted}`);
        setSelected([]);
        setSearch("");
      }
      await load();
    });
  };

  const revoke = (assignmentId: string, label: string, siteNote: string | null) => {
    start(async () => {
      const res = await revokeClientAccessAction({ clientId, assignmentId });
      if (!res.ok) toast.error("Access not removed", { description: res.error });
      else if (siteNote) toast.success(`Client grant removed from ${label}`, { description: `They still see this client: ${siteNote}.` });
      else toast.success(`${label} can no longer see this client`);
      await load();
    });
  };

  const roleCount = (role: string) => data?.roles.find((r) => r.value === role)?.count ?? 0;

  return (
    <Card className="space-y-3 p-4" aria-labelledby="client-access-heading">
      <div>
        <h2 id="client-access-heading" className="nx-eyebrow">
          Who can see this client
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          Admins see every client. Anyone else sees this client if it&apos;s granted to them or to their role here, or
          if they hold one of its sites. Creating a client grants it to its creator; you can remove that like any other.
        </p>
        {data && (
          <p className="text-muted-foreground mt-1 text-xs" data-testid="client-created-by">
            {data.createdBy
              ? `Created by ${data.createdBy.label} on ${formatDate(data.createdBy.at)} — a record only; it doesn't give access.`
              : "Created by: not recorded."}
          </p>
        )}
      </div>

      {loadError && <p className="text-xs text-red-700">{loadError}</p>}
      {!data && !loadError && <p className="text-muted-foreground text-xs">Loading…</p>}

      {data && (
        <>
          {data.rows.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              {data.throughSitesOnly.length === 0
                ? "Only Admins can see this client."
                : "No one is granted this client directly."}
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs" aria-label="Granted access">
              {data.rows.map((r) => {
                const label = r.role ? `Everyone with the ${r.label} role` : r.label;
                return (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                    <span>
                      {label}
                      {r.role && <span className="text-muted-foreground"> · {peopleCount(roleCount(r.role))}</span>}
                      {r.siteNote && <span className="text-muted-foreground block text-[11px]">{r.siteNote}</span>}
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => revoke(r.id, label, r.siteNote)}
                      aria-label={`Remove ${label}`}
                      className="text-muted-foreground hover:text-brand-charcoal text-[11px] underline disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {data.throughSitesOnly.length > 0 && (
            <div className="text-xs" aria-label="Sees this client through its sites">
              <p className="text-muted-foreground mb-1">
                Also see this client through its sites (remove them from those sites to take it away):
              </p>
              <ul className="space-y-0.5">
                {data.throughSitesOnly.map((p) => (
                  <li key={p.id}>
                    {p.label} <span className="text-muted-foreground">· {throughSites(p.sites)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="border-t border-[var(--border)] pt-3">
            <p className="mb-1.5 text-xs font-medium">Give access</p>
            <div
              className="mb-2 flex min-h-[34px] flex-wrap items-center gap-1.5 rounded border border-[var(--border)] p-1.5"
              aria-label="Chosen to grant"
            >
              {selected.length === 0 ? (
                <span className="text-muted-foreground px-1 text-xs">Nobody chosen yet</span>
              ) : (
                selected.map((e) => {
                  const c = chipFor(e);
                  return (
                    <PickerChip key={entryKey(e)} onRemove={() => toggle(e)} removeLabel={`Remove ${c.label}`}>
                      {c.label}
                      {c.note && <span className="text-muted-foreground">({c.note})</span>}
                    </PickerChip>
                  );
                })
              )}
            </div>

            <PickerSearch value={search} onChange={setSearch} placeholder="Search people & roles…" />
            <PickerList>
              <AccessOptionGroup title="People" options={options.people} onToggle={toggle} pending={pending} empty={
                search ? "No people match." : "No other active users. Admins already see every client."
              } />
              <AccessOptionGroup title="Roles" options={options.roles} onToggle={toggle} pending={pending} empty="No roles match." />
            </PickerList>

            <div className="mt-3 flex justify-end">
              <Button size="sm" disabled={selected.length === 0 || pending} onClick={grant}>
                {pending ? "Saving…" : selected.length > 1 ? `Grant access (${selected.length})` : "Grant access"}
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

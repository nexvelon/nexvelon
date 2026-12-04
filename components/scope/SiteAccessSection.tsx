"use client";

// SCOPE-1 / SCOPE-1B — "Who can see this site". Admin-only (the page renders it
// only for an Active Admin; the actions re-check).
//
// SCOPE-1B: pick several people and roles, see them as removable chips, grant them
// all in one action (all or nothing; one audit row each). Anyone who already has
// access is shown as granted, not hidden. A person already covered by a granted
// or chosen role can still be picked, with a note saying it's redundant. Built
// from the same picker parts as the quote recipient picker (QUOTE-PORTAL-2).

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PickerChip, PickerList, PickerOptionRow, PickerSearch } from "@/components/pickers/PickerParts";
import {
  grantSiteAccessManyAction,
  listSiteAccessAction,
  revokeSiteAccessAction,
} from "@/app/(app)/sites/[id]/access-actions";
import {
  buildOptions,
  coveredByRole,
  entryKey,
  peopleCount,
  type Entry,
  type PickerOption,
} from "@/lib/scope/site-access-picker";

type AccessData = Extract<Awaited<ReturnType<typeof listSiteAccessAction>>, { ok: true }>["data"];

export function SiteAccessSection({ siteId }: { siteId: string }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Entry[]>([]);
  const [search, setSearch] = useState("");
  const [pending, start] = useTransition();

  const load = useCallback(async () => {
    const res = await listSiteAccessAction(siteId);
    if (res.ok) {
      setData(res.data);
      setLoadError(null);
    } else setLoadError(res.error);
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const granted = useMemo(
    () => (data?.rows ?? []).map((r) => ({ userId: r.userId, role: r.role as string | null })),
    [data]
  );
  const options = useMemo(
    () =>
      data
        ? buildOptions({ users: data.users, roles: data.roles, granted, selected, search })
        : { people: [], roles: [] },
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
      const res = await grantSiteAccessManyAction({ siteId, entries: selected });
      if (!res.ok) toast.error("Access not granted", { description: res.error });
      else {
        toast.success(res.data.granted === 1 ? "Access granted" : `Access granted to ${res.data.granted}`);
        setSelected([]);
        setSearch("");
      }
      await load();
    });
  };

  const revoke = (assignmentId: string, label: string) => {
    start(async () => {
      const res = await revokeSiteAccessAction({ siteId, assignmentId });
      if (!res.ok) toast.error("Access not removed", { description: res.error });
      else toast.success(`${label} can no longer see this site`);
      await load();
    });
  };

  const roleCount = (role: string) => data?.roles.find((r) => r.value === role)?.count ?? 0;

  return (
    <Card className="space-y-3 p-4" aria-labelledby="site-access-heading">
      <div>
        <h2 id="site-access-heading" className="nx-eyebrow">
          Who can see this site
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          Admins see every site. Anyone else sees this site, and its client, only if it&apos;s assigned to them
          or to their role. A role grant also covers anyone given that role later.
        </p>
      </div>

      {loadError && <p className="text-xs text-red-700">{loadError}</p>}
      {!data && !loadError && <p className="text-muted-foreground text-xs">Loading…</p>}

      {data && (
        <>
          {data.rows.length === 0 ? (
            <p className="text-muted-foreground text-xs">Only Admins can see this site.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs" aria-label="Granted access">
              {data.rows.map((r) => {
                const label = r.role ? `Everyone with the ${r.label} role` : r.label;
                return (
                  <li key={r.id} className="flex items-center justify-between py-1.5">
                    <span>
                      {label}
                      {r.role && <span className="text-muted-foreground"> · {peopleCount(roleCount(r.role))}</span>}
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => revoke(r.id, label)}
                      className="text-muted-foreground hover:text-brand-charcoal text-[11px] underline disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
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
              <OptionGroup title="People" options={options.people} onToggle={toggle} pending={pending} empty={
                search ? "No people match." : "No other active users. Admins already see every site."
              } />
              <OptionGroup title="Roles" options={options.roles} onToggle={toggle} pending={pending} empty="No roles match." />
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

function OptionGroup({
  title,
  options,
  onToggle,
  pending,
  empty,
}: {
  title: string;
  options: PickerOption[];
  onToggle: (e: Entry) => void;
  pending: boolean;
  empty: string;
}) {
  return (
    <div role="group" aria-label={title}>
      <p className="text-muted-foreground bg-[var(--muted)] px-3 py-1 text-[10px] font-medium uppercase tracking-wide">
        {title}
      </p>
      {options.length === 0 ? (
        <p className="text-muted-foreground px-3 py-2 text-xs">{empty}</p>
      ) : (
        options.map((o) => (
          <PickerOptionRow
            key={entryKey(o.entry)}
            title={o.label}
            detail={
              <>
                {o.detail}
                {o.coveredBy && !o.granted && ` · already covered by the ${o.coveredBy} role`}
              </>
            }
            actions={
              o.granted ? (
                <span className="text-muted-foreground text-[11px]">Already granted</span>
              ) : (
                <Button
                  size="sm"
                  variant={o.selected ? "default" : "outline"}
                  aria-pressed={o.selected}
                  aria-label={`${o.selected ? "Unselect" : "Select"} ${o.label}`}
                  disabled={pending}
                  onClick={() => onToggle(o.entry)}
                >
                  {o.selected ? "Selected" : "Select"}
                </Button>
              )
            }
          />
        ))
      )}
    </div>
  );
}

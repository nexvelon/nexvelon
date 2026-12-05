"use client";

// "Who can see this <record>" — ONE control for per-record grants. SCOPE-4 built it
// for clients; SOLD-BY-1 reuses it for service contracts. It matches the SCOPE-1B site
// picker (same parts: AccessOptionGroup, buildOptions, chips): pick several people and
// roles, grant once (all or nothing, one audit row each), already-granted shown as
// such, Remove per row.
//
// Per record type the caller supplies the three actions, the wording, and optional
// extras: a note per row (clients: "also sees this client through 2 assigned sites"),
// a "sees it another way" list, and a record line (who created / sold it).

import { useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PickerChip, PickerList, PickerSearch } from "@/components/pickers/PickerParts";
import { AccessOptionGroup } from "@/components/scope/AccessOptionGroup";
import { buildOptions, coveredByRole, entryKey, peopleCount, type Entry } from "@/lib/scope/site-access-picker";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface RecordAccessRow {
  id: string;
  userId: string | null;
  role: string | null;
  label: string;
  createdAt: string;
  /** Shown under the row when removing it won't take the record away. */
  siteNote?: string | null;
}

export interface RecordAccessData {
  rows: RecordAccessRow[];
  users: { id: string; label: string; role: string; roleLabel: string }[];
  roles: { value: string; label: string; count: number }[];
  /** People who see the record another way (clients: through its sites). */
  throughSitesOnly?: { id: string; label: string; sites: number }[];
}

export interface RecordAccessConfig {
  /** "client" / "contract" — used in every message. */
  noun: string;
  headingId: string;
  heading: string;
  intro: ReactNode;
  /** A record line under the intro (e.g. who created / sold it), or null. */
  recordLine?: (data: RecordAccessData) => ReactNode;
  /** Shown when nobody is granted. */
  emptyText: (data: RecordAccessData) => string;
  /** Heading + item renderer for the "sees it another way" list. */
  otherAccess?: { label: string; intro: string; item: (p: { label: string; sites: number }) => ReactNode };
  list: () => Promise<Result<RecordAccessData>>;
  grantMany: (entries: Entry[]) => Promise<Result<{ granted: number }>>;
  revoke: (assignmentId: string) => Promise<Result<null>>;
}

export function RecordAccessSection({ config }: { config: RecordAccessConfig }) {
  const [data, setData] = useState<RecordAccessData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Entry[]>([]);
  const [search, setSearch] = useState("");
  const [pending, start] = useTransition();
  const { list, grantMany, revoke: revokeAction, noun } = config;

  const load = useCallback(async () => {
    const res = await list();
    if (res.ok) {
      setData(res.data);
      setLoadError(null);
    } else setLoadError(res.error);
  }, [list]);

  useEffect(() => {
    void load();
  }, [load]);

  const granted = useMemo(() => (data?.rows ?? []).map((r) => ({ userId: r.userId, role: r.role })), [data]);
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
      const res = await grantMany(selected);
      if (!res.ok) toast.error("Access not granted", { description: res.error });
      else {
        toast.success(res.data.granted === 1 ? "Access granted" : `Access granted to ${res.data.granted}`);
        setSelected([]);
        setSearch("");
      }
      await load();
    });
  };

  const revoke = (assignmentId: string, label: string, siteNote: string | null | undefined) => {
    start(async () => {
      const res = await revokeAction(assignmentId);
      if (!res.ok) toast.error("Access not removed", { description: res.error });
      else if (siteNote) toast.success(`Grant removed from ${label}`, { description: `They still see this ${noun}: ${siteNote}.` });
      else toast.success(`${label} can no longer see this ${noun}`);
      await load();
    });
  };

  const roleCount = (role: string) => data?.roles.find((r) => r.value === role)?.count ?? 0;
  const others = data?.throughSitesOnly ?? [];

  return (
    <Card className="space-y-3 p-4" aria-labelledby={config.headingId}>
      <div>
        <h2 id={config.headingId} className="nx-eyebrow">
          {config.heading}
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">{config.intro}</p>
        {data && config.recordLine && config.recordLine(data)}
      </div>

      {loadError && <p className="text-xs text-red-700">{loadError}</p>}
      {!data && !loadError && <p className="text-muted-foreground text-xs">Loading…</p>}

      {data && (
        <>
          {data.rows.length === 0 ? (
            <p className="text-muted-foreground text-xs">{config.emptyText(data)}</p>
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

          {config.otherAccess && others.length > 0 && (
            <div className="text-xs" aria-label={config.otherAccess.label}>
              <p className="text-muted-foreground mb-1">{config.otherAccess.intro}</p>
              <ul className="space-y-0.5">
                {others.map((p) => (
                  <li key={p.id}>{config.otherAccess!.item(p)}</li>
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
              <AccessOptionGroup
                title="People"
                options={options.people}
                onToggle={toggle}
                pending={pending}
                empty={search ? "No people match." : `No other active users. Admins already see every ${noun}.`}
              />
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

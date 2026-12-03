"use client";

// SCOPE-1 — "Who can see this site". Admin-only (the page renders it only for
// an Active Admin; the actions re-check). Grant to one person or to a whole role;
// remove any grant. Admins aren't listed: they always see every site.

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import {
  grantSiteAccessAction,
  listSiteAccessAction,
  revokeSiteAccessAction,
} from "@/app/(app)/sites/[id]/access-actions";
import type { Role } from "@/lib/types";

type AccessData = Extract<Awaited<ReturnType<typeof listSiteAccessAction>>, { ok: true }>["data"];

export function SiteAccessSection({ siteId }: { siteId: string }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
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

  const grant = () => {
    if (!choice) return;
    const [kind, value] = choice.split(":");
    start(async () => {
      const res = await grantSiteAccessAction({
        siteId,
        userId: kind === "user" ? value : null,
        role: kind === "role" ? (value as Role) : null,
      });
      if (!res.ok) toast.error("Access not granted", { description: res.error });
      else {
        toast.success("Access granted");
        setChoice("");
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

  return (
    <Card className="space-y-3 p-4" aria-labelledby="site-access-heading">
      <div>
        <h2 id="site-access-heading" className="nx-eyebrow">
          Who can see this site
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          Admins see every site. Anyone else sees this site, and its client, only if it&apos;s assigned to them
          or to their role.
        </p>
      </div>

      {loadError && <p className="text-xs text-red-700">{loadError}</p>}
      {!data && !loadError && <p className="text-muted-foreground text-xs">Loading…</p>}

      {data && (
        <>
          {data.rows.length === 0 ? (
            <p className="text-muted-foreground text-xs">Only Admins can see this site.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {data.rows.map((r) => {
                const label = r.role ? `Everyone with the ${r.label} role` : r.label;
                return (
                  <li key={r.id} className="flex items-center justify-between py-1.5">
                    <span>{label}</span>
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

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="site-access-choice" className="sr-only">
              Person or role to grant
            </label>
            <select
              id="site-access-choice"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              className="bg-card rounded-md border border-[var(--border)] px-2 py-1 text-xs"
            >
              <option value="">Choose a person or role…</option>
              {data.users.length > 0 && (
                <optgroup label="People">
                  {data.users.map((u) => (
                    <option key={u.id} value={`user:${u.id}`}>
                      {u.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Roles">
                {data.roles.map((r) => (
                  <option key={r.value} value={`role:${r.value}`}>
                    Everyone with the {r.label} role
                  </option>
                ))}
              </optgroup>
            </select>
            <button
              type="button"
              disabled={!choice || pending}
              onClick={grant}
              className="rounded-md px-3 py-1 text-[11px] font-medium text-white disabled:opacity-50"
              style={{ background: "var(--brand-primary)" }}
            >
              {pending ? "Saving…" : "Grant access"}
            </button>
          </div>
        </>
      )}
    </Card>
  );
}

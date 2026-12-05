"use client";

// SCOPE-5 — "Record visibility": the records level and the service-contract switch, in
// plain words, for a role (Role baselines) or one person (their permission sheet).
// Replaces the bare `records` row of the permission grid: Jay sets these rarely, so
// every choice says what it actually reveals (§2.8). Saving goes through the audited
// permission editors (app/(app)/users/record-level-actions.ts).

import { useCallback, useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import {
  ADMIN_NOTE,
  CONTRACTS_SWITCH,
  LEVELS,
  levelLabel,
  type OverrideTarget,
  type RecordLevel,
  type UserLevelChoice,
} from "@/lib/scope/record-level";
import {
  getRoleRecordAccessAction,
  getUserRecordAccessAction,
  setRoleContractsSwitchAction,
  setRoleRecordLevelAction,
  setUserContractsSwitchAction,
  setUserRecordLevelAction,
  type RoleRecordAccess,
  type UserRecordAccess,
} from "@/app/(app)/users/record-level-actions";
import { ROLE_LABELS } from "@/lib/permissions";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";

type Target = { kind: "role"; role: Role; editable: boolean } | { kind: "user"; userId: string; onChanged?: () => void };

export function RecordVisibilityControl({ target }: { target: Target }) {
  const [role, setRole] = useState<RoleRecordAccess | null>(null);
  const [user, setUser] = useState<UserRecordAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const key = target.kind === "role" ? target.role : target.userId;
  const load = useCallback(async () => {
    setError(null);
    if (target.kind === "role") {
      if (target.role === "Admin") return;
      const res = await getRoleRecordAccessAction(target.role);
      if (res.ok) setRole(res.data);
      else setError(res.error);
    } else {
      const res = await getUserRecordAccessAction(target.userId);
      if (res.ok) setUser(res.data);
      else setError(res.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    setRole(null);
    setUser(null);
    void load();
  }, [load]);

  const isAdminTarget = (target.kind === "role" && target.role === "Admin") || user?.role === "Admin";

  const save = (run: () => Promise<{ ok: true; data: { changed: number } } | { ok: false; error: string }>, done: string) =>
    start(async () => {
      const res = await run();
      if (!res.ok) toast.error("Not changed", { description: res.error });
      else if (res.data.changed > 0) toast.success(done);
      await load();
      if (target.kind === "user") target.onChanged?.();
    });

  const askReason = (what: string) => {
    const r = window.prompt(`Reason for ${what} (required for the permission history):`);
    if (r == null) return null;
    if (!r.trim()) {
      toast.error("A reason is required.");
      return null;
    }
    return r.trim();
  };

  // ── choices ──
  const pickLevel = (level: RecordLevel | "default") => {
    if (target.kind === "role") {
      if (!target.editable || level === "default") return;
      save(() => setRoleRecordLevelAction({ role: target.role, level }), `${ROLE_LABELS[target.role]}: ${levelLabel(level)}`);
    } else {
      const reason = level === "default" ? undefined : askReason(`setting this person to "${levelLabel(level)}"`);
      if (level !== "default" && !reason) return;
      save(() => setUserRecordLevelAction({ userId: target.userId, choice: level as UserLevelChoice, reason: reason ?? undefined }), "Record visibility updated");
    }
  };

  const pickContracts = (state: OverrideTarget) => {
    if (target.kind === "role") {
      if (!target.editable || state === "denied") return;
      save(() => setRoleContractsSwitchAction({ role: target.role, on: state === "granted" }), "Service contract access updated");
    } else {
      const reason = state === "default" ? undefined : askReason(state === "granted" ? "letting this person see all service contracts" : "keeping this person off all service contracts");
      if (state !== "default" && !reason) return;
      save(() => setUserContractsSwitchAction({ userId: target.userId, state, reason: reason ?? undefined }), "Service contract access updated");
    }
  };

  const disabled = pending || (target.kind === "role" && !target.editable);

  return (
    <Card className="space-y-4 p-4" aria-labelledby="record-visibility-heading">
      <div>
        <h2 id="record-visibility-heading" className="nx-eyebrow">
          Record visibility
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          {target.kind === "role"
            ? "Which records everyone with this role can see. One person can be set differently from their own permissions."
            : "Which records this person can see. Leave on “Same as role” unless they need something different from their role."}
        </p>
      </div>

      {isAdminTarget ? (
        <p className="text-xs">{ADMIN_NOTE}</p>
      ) : error ? (
        <p className="text-xs text-red-700">{error}</p>
      ) : (target.kind === "role" ? !role : !user) ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
        </p>
      ) : (
        <>
          <fieldset className="space-y-1.5" disabled={disabled}>
            <legend className="mb-1 text-xs font-medium">Level</legend>
            {target.kind === "user" && user && (
              <Choice
                name="level"
                checked={user.choice === "default"}
                onPick={() => pickLevel("default")}
                label={`Same as role (${ROLE_LABELS[user.role]}: ${levelLabel(user.roleLevel)})`}
                reveals="Follows the role. If the role changes, so does this person."
              />
            )}
            {LEVELS.map((l) => (
              <Choice
                key={l.value}
                name="level"
                checked={target.kind === "role" ? role?.level === l.value : user?.choice === l.value}
                onPick={() => pickLevel(l.value)}
                label={l.label}
                reveals={l.reveals}
              />
            ))}
            {target.kind === "user" && user && (
              <p className="text-muted-foreground pt-1 text-[11px]">
                In effect now: <span className="text-foreground font-medium">{levelLabel(user.effectiveLevel)}</span>
              </p>
            )}
          </fieldset>

          <fieldset className="space-y-1.5 border-t border-[var(--border)] pt-3" disabled={disabled}>
            <legend className="mb-1 pt-3 text-xs font-medium">{CONTRACTS_SWITCH.label}</legend>
            <p className="text-muted-foreground text-[11px]">{CONTRACTS_SWITCH.reveals}</p>
            <p className="text-[11px] font-medium">{CONTRACTS_SWITCH.separate}</p>
            {target.kind === "role" && role ? (
              <>
                <Choice name="contracts" checked={!role.seesAllContracts} onPick={() => pickContracts("default")} label="Off" reveals="Only contracts they sold or that are shared with them." />
                <Choice name="contracts" checked={role.seesAllContracts} onPick={() => pickContracts("granted")} label="On" reveals="Every service contract." />
              </>
            ) : user ? (
              <>
                <Choice
                  name="contracts"
                  checked={user.contracts === "default"}
                  onPick={() => pickContracts("default")}
                  label={`Same as role (${user.roleSeesAllContracts ? "on" : "off"})`}
                  reveals="Follows the role."
                />
                <Choice name="contracts" checked={user.contracts === "granted"} onPick={() => pickContracts("granted")} label="On for this person" reveals="Every service contract, whatever their role says." />
                <Choice name="contracts" checked={user.contracts === "denied"} onPick={() => pickContracts("denied")} label="Off for this person" reveals="Only contracts they sold or that are shared with them, whatever their role says." />
                <p className="text-muted-foreground pt-1 text-[11px]">
                  In effect now: <span className="text-foreground font-medium">{user.effectiveSeesAllContracts ? "sees every service contract" : "own and shared contracts only"}</span>
                </p>
              </>
            ) : null}
          </fieldset>
          {pending && (
            <p className="text-muted-foreground flex items-center gap-2 text-[11px]">
              <Loader2 className="h-3 w-3 animate-spin" /> Saving…
            </p>
          )}
        </>
      )}
    </Card>
  );
}

function Choice({
  name,
  checked,
  onPick,
  label,
  reveals,
}: {
  name: string;
  checked: boolean;
  onPick: () => void;
  label: string;
  reveals: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2 rounded border px-2.5 py-2 text-xs",
        checked ? "border-foreground/40 bg-muted/40" : "border-[var(--border)]"
      )}
    >
      <input type="radio" name={name} checked={checked} onChange={() => !checked && onPick()} className="mt-0.5" />
      <span>
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground block text-[11px]">{reveals}</span>
      </span>
    </label>
  );
}

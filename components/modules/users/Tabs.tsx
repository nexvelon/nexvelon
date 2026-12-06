"use client";
import { businessDate, businessDateTime } from "@/lib/format";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  Activity,
  Check,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { UserPermissionsSheet } from "@/components/modules/users/UserPermissionsSheet";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AuditEventWithProfile } from "@/lib/api/audit";
import { ALL_ACTIONS, ALL_RESOURCES, ROLE_DESCRIPTIONS, ROLE_LABELS, isApplicableCell } from "@/lib/permissions";
import { permKey } from "@/lib/permissions/admin-ui";
import {
  NAME_ONLY_ROLES,
  REAL_ROLES,
  aliasHoldersByRole,
  countUsersByRole,
} from "@/lib/permissions/roles";
import { getRoleMatrixAction } from "@/app/(app)/users/role-permission-actions";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth/AuthProvider";
import { normalizeDbRole } from "@/lib/auth/normalize-role";
import {
  reactivateUserAction,
  suspendUserAction,
  terminateUserAction,
  setUserGrantAction,
} from "@/app/(app)/users/actions";
import { GRANT_EDIT_DISCOUNT } from "@/lib/grants";
import type { Role } from "@/lib/types";
import type { DbProfile, DbProfileStatus } from "@/lib/types/database";

// PERM-FIX-1 — one role list for every tab (lib/permissions/roles.ts).
const ROLES = REAL_ROLES;

/** Every resource × action cell the enforced matrix can hold. */
// Only cells that mean something (PERM-GRANULAR-1: the stock-task columns apply to
// Inventory alone).
const TOTAL_CELLS = ALL_RESOURCES.reduce(
  (n, r) => n + ALL_ACTIONS.filter((a) => isApplicableCell(r, a)).length,
  0
);

/** The ENFORCED role matrix (role_permission_matrix), loaded fresh each time a
 *  tab that shows it opens, so it reflects edits made on Role Baselines. */
function useRoleMatrix() {
  const [matrix, setMatrix] = useState<Record<string, Set<string>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await getRoleMatrixAction();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const m: Record<string, Set<string>> = {};
    for (const r of ROLES) m[r] = new Set(res.data[r] ?? []);
    setMatrix(m);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { matrix, error };
}

function initials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

// ────────────────────────────────────────────────────────────────────────────
// USERS
// ────────────────────────────────────────────────────────────────────────────

type StatusFilter = "all" | "Active" | "Invited" | "Suspended" | "Terminated";

const STATUS_PILL: Record<DbProfileStatus, { label: string; cls: string }> = {
  Active: { label: "Active", cls: "bg-emerald-50 text-emerald-700" },
  Invited: { label: "Invited", cls: "bg-amber-50 text-amber-800" },
  Suspended: { label: "Suspended", cls: "bg-red-50 text-red-700" },
  Terminated: { label: "Terminated", cls: "bg-zinc-100 text-zinc-700" },
};

function profileDisplayName(p: DbProfile): string {
  const first = (p.first_name ?? "").trim();
  const last = (p.last_name ?? "").trim();
  const display = (p.display_name ?? "").trim();
  const composed = [first, last].filter(Boolean).join(" ");
  const localPart = p.email.split("@")[0] ?? p.email;
  return display || composed || localPart;
}

interface UsersTabProps {
  realUsers: DbProfile[];
  grantsByUser: Record<string, string[]>;
  onInvite: () => void;
}

export function UsersTab({ realUsers, grantsByUser, onInvite }: UsersTabProps) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | Role>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // PERM-4: the per-user override editor sheet target.
  const [permTarget, setPermTarget] = useState<{ id: string; name: string } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return realUsers.filter((u) => {
      const appRole = normalizeDbRole(u.role);
      if (roleFilter !== "all" && appRole !== roleFilter) return false;
      if (statusFilter !== "all" && u.status !== statusFilter) return false;
      if (q) {
        const name = profileDisplayName(u).toLowerCase();
        if (!name.includes(q) && !u.email.toLowerCase().includes(q))
          return false;
      }
      return true;
    });
  }, [realUsers, roleFilter, statusFilter, search]);

  return (
    <div className="space-y-4">
      <div className="bg-card flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border)] p-3 shadow-sm">
        <div className="relative max-w-xs flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            placeholder="Search name or email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select
          value={roleFilter}
          onValueChange={(v) =>
            setRoleFilter((v ?? "all") as typeof roleFilter)
          }
        >
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {ROLE_LABELS[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={statusFilter}
          onValueChange={(v) => setStatusFilter((v ?? "all") as StatusFilter)}
        >
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="Active">Active</SelectItem>
            <SelectItem value="Invited">Invited</SelectItem>
            <SelectItem value="Suspended">Suspended</SelectItem>
            <SelectItem value="Terminated">Terminated</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={onInvite} className="ml-auto">
          + Invite User
        </Button>
      </div>

      <Card className="bg-card overflow-hidden p-0 shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"></TableHead>
              <TableHead className="text-[11px] uppercase">Name</TableHead>
              <TableHead className="text-[11px] uppercase">Email</TableHead>
              <TableHead className="text-[11px] uppercase">Role</TableHead>
              <TableHead className="text-[11px] uppercase">Department</TableHead>
              <TableHead className="text-[11px] uppercase">Status</TableHead>
              <TableHead className="text-[11px] uppercase">Last Login</TableHead>
              <TableHead className="text-[11px] uppercase">MFA</TableHead>
              <TableHead className="text-[11px] uppercase">Discounts</TableHead>
              <TableHead className="w-10"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={10}
                  className="text-muted-foreground py-12 text-center text-xs"
                >
                  No matching users.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((u) => {
              const name = profileDisplayName(u);
              const appRole = normalizeDbRole(u.role);
              const pill = STATUS_PILL[u.status];
              return (
                <TableRow key={u.id} className="hover:bg-brand-gold/5">
                  <TableCell>
                    <Avatar className="h-7 w-7">
                      <AvatarFallback
                        className="text-[9px] font-semibold text-white"
                        style={{ backgroundColor: "var(--brand-primary)" }}
                      >
                        {initials(name)}
                      </AvatarFallback>
                    </Avatar>
                  </TableCell>
                  <TableCell className="text-brand-charcoal text-xs font-medium">
                    {name}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {u.email}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span className="bg-brand-navy/10 text-brand-navy rounded px-1.5 py-0.5 text-[10px]">
                      {ROLE_LABELS[appRole]}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {u.department ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium",
                        pill.cls
                      )}
                    >
                      {pill.label}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs tabular-nums">
                    {u.last_login_at ? businessDateTime(u.last_login_at) : "—"}
                  </TableCell>
                  <TableCell>
                    {u.mfa_enrolled ? (
                      <Check className="text-emerald-600 h-4 w-4" />
                    ) : (
                      <X className="text-muted-foreground/40 h-4 w-4" />
                    )}
                  </TableCell>
                  <TableCell>
                    <DiscountGrantToggle
                      userId={u.id}
                      isAdmin={appRole === "Admin"}
                      initialEnabled={
                        grantsByUser[u.id]?.includes(GRANT_EDIT_DISCOUNT) ?? false
                      }
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      {/* AUD-3 — per-user activity (gated users:view on the page). */}
                      <Button size="xs" variant="ghost" render={<Link href={`/users/${u.id}/activity`} />}>
                        <Activity className="mr-1 h-3.5 w-3.5" /> Activity
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setPermTarget({ id: u.id, name: profileDisplayName(u) })}
                      >
                        <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Permissions
                      </Button>
                      <UserRowActions profile={u} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <UserPermissionsSheet
        userId={permTarget?.id ?? null}
        userName={permTarget?.name ?? ""}
        open={permTarget !== null}
        onOpenChange={(o) => { if (!o) setPermTarget(null); }}
      />
    </div>
  );
}

// Chunk 3c — per-user "Can edit discounts" toggle. Admins always can (shown
// on + disabled, the grant is moot); for everyone else it flips the
// quotes.edit_discount grant via the requireAdmin-gated action. Optimistic.
function DiscountGrantToggle({
  userId,
  isAdmin,
  initialEnabled,
}: {
  userId: string;
  isAdmin: boolean;
  initialEnabled: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, startTransition] = useTransition();

  if (isAdmin) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1 text-[10px]">
        <Check className="text-emerald-600 h-3.5 w-3.5" />
        Always
      </span>
    );
  }

  const toggle = (next: boolean) => {
    setEnabled(next); // optimistic
    startTransition(async () => {
      const res = await setUserGrantAction(userId, GRANT_EDIT_DISCOUNT, next);
      if (!res.ok) {
        setEnabled(!next); // revert
        toast.error(res.error);
      } else {
        toast.success(
          next ? "Discount editing granted" : "Discount editing revoked"
        );
      }
    });
  };

  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
      <input
        type="checkbox"
        checked={enabled}
        disabled={pending}
        onChange={(e) => toggle(e.target.checked)}
      />
      <span className="text-muted-foreground">{enabled ? "On" : "Off"}</span>
    </label>
  );
}

// Per-row action menu (Suspend / Reactivate / Terminate).
// Calls server actions in app/(app)/users/actions.ts. Disabled when the
// row is the signed-in user (you can't suspend yourself out of the UI).
function UserRowActions({ profile }: { profile: DbProfile }) {
  const { user: me } = useAuth();
  const [pending, startTransition] = useTransition();
  const isSelf = me?.id === profile.id;
  const isTerminated = profile.status === "Terminated";

  const run = (
    fn: typeof suspendUserAction,
    confirmMsg: string,
    successMsg: string
  ) => {
    if (isSelf) return;
    if (typeof window !== "undefined" && !window.confirm(confirmMsg)) return;
    startTransition(async () => {
      const result = await fn(profile.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(successMsg);
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="text-muted-foreground hover:bg-muted hover:text-brand-charcoal inline-flex h-8 w-8 items-center justify-center rounded-md disabled:opacity-50"
        aria-label={`Actions for ${profile.email}`}
        disabled={pending || isSelf || isTerminated}
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 p-0">
        {/* Plain div instead of <DropdownMenuLabel>. The Base UI primitive
            wraps Menu.GroupLabel which v1.4.x throws on outside a Menu.Group;
            using a div sidesteps the constraint entirely (same fix as the
            AvatarMenu rewrite in 0f51609). */}
        <div className="text-muted-foreground truncate px-3 py-2 text-[11px] uppercase tracking-wider">
          {profile.email}
        </div>
        <DropdownMenuSeparator />
        {(profile.status === "Active" || profile.status === "Invited") && (
          <DropdownMenuItem
            onClick={() =>
              run(
                suspendUserAction,
                `Suspend ${profileDisplayName(profile)}? Active sessions will be revoked.`,
                "User suspended."
              )
            }
          >
            <Pencil className="mr-2 h-3.5 w-3.5" />
            Suspend
          </DropdownMenuItem>
        )}
        {profile.status === "Suspended" && (
          <DropdownMenuItem
            onClick={() =>
              run(
                reactivateUserAction,
                `Reactivate ${profileDisplayName(profile)}?`,
                "User reactivated."
              )
            }
          >
            <RefreshCw className="mr-2 h-3.5 w-3.5" />
            Reactivate
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            run(
              terminateUserAction,
              `Terminate ${profileDisplayName(profile)}? They will be signed out everywhere and unable to sign back in. This cannot be undone from the UI.`,
              "User terminated."
            )
          }
          className="text-red-600 focus:text-red-700"
        >
          <X className="mr-2 h-3.5 w-3.5" />
          Terminate
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// ROLES
// ────────────────────────────────────────────────────────────────────────────

export function RolesTab({
  realUsers,
  onEdit,
}: {
  realUsers: DbProfile[];
  /** Open this role in the Role Baselines editor (the real, audited editor). */
  onEdit: (role: Role) => void;
}) {
  const { matrix, error } = useRoleMatrix();
  const counts = useMemo(() => countUsersByRole(realUsers), [realUsers]);
  const aliases = useMemo(() => aliasHoldersByRole(realUsers), [realUsers]);

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-700">Couldn&rsquo;t load the permission matrix: {error}</p>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((r) => {
          const granted = matrix?.[r]?.size ?? null;
          const userCount = counts[r];
          return (
            <Card key={r} className="border-t-2 border-t-[#C9A24B] p-4 shadow-sm transition-shadow hover:shadow-md">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-brand-navy font-serif text-base">{ROLE_LABELS[r]}</h3>
                  <p className="text-muted-foreground text-[11px]">
                    {userCount} {userCount === 1 ? "user" : "users"} assigned
                    {aliases[r]?.map((a) => ` (incl. ${a.count} ${a.label})`).join("")}
                  </p>
                </div>
                <Shield className="text-brand-gold h-4 w-4" />
              </div>
              <p className="text-muted-foreground mt-2 text-[11px]">{ROLE_DESCRIPTIONS[r]}</p>
              <div className="mt-3">
                <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
                  <div
                    className="bg-brand-gold h-full"
                    style={{ width: `${granted === null ? 0 : (granted / TOTAL_CELLS) * 100}%` }}
                  />
                </div>
                <p className="text-muted-foreground mt-1 text-[11px] tabular-nums">
                  {granted === null ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" /> Loading permissions…
                    </span>
                  ) : (
                    `${granted} of ${TOTAL_CELLS} permissions granted`
                  )}
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Button size="xs" variant="outline" onClick={() => onEdit(r)}>
                  <Pencil className="mr-1 h-3 w-3" />
                  Edit
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <Card className="bg-card p-4 shadow-sm">
        <h3 className="text-brand-navy font-serif text-sm">Role names without permissions of their own</h3>
        <p className="text-muted-foreground mt-1 text-[11px]">
          These exist in the database but aren&rsquo;t separate roles yet, so they can&rsquo;t be invited.
        </p>
        <ul className="mt-2 space-y-1 text-xs">
          {NAME_ONLY_ROLES.map((a) => (
            <li key={a.value}>
              <span className="font-medium">{a.label}</span>
              <span className="text-muted-foreground"> · {a.missing}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// PERMISSIONS MATRIX
// ────────────────────────────────────────────────────────────────────────────

// PERM-FIX-1 — the ENFORCED matrix (role_permission_matrix) for every role side by
// side, read-only. It used to render a static catalog of 78 mostly unenforced
// permissions, which didn't match what the app checks. Editing happens on Role
// Baselines (one role at a time, audited).
export function PermissionsMatrixTab({ onEdit }: { onEdit: (role: Role) => void }) {
  const { matrix, error } = useRoleMatrix();
  if (error) return <p className="text-sm text-red-700">Couldn&rsquo;t load the permission matrix: {error}</p>;
  if (!matrix) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 p-6 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </p>
    );
  }
  return (
    <Card className="bg-card overflow-hidden p-0 shadow-sm">
      <p className="text-muted-foreground border-b border-[var(--border)] px-3 py-2 text-[11px]">
        What each role is allowed, exactly as the app enforces it. To change a role, use Edit (it opens Role Baselines).
      </p>
      <div className="overflow-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="bg-muted/40">
              <th className="bg-card sticky left-0 top-0 z-10 border-r border-b border-[var(--border)] px-3 py-2 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                Role
              </th>
              {ALL_RESOURCES.map((resource) => (
                <th
                  key={resource}
                  colSpan={ALL_ACTIONS.length}
                  className="border-l border-r border-b border-[var(--border)] px-2 py-1 text-center"
                >
                  <span className="font-serif text-[11px] text-brand-navy">{resource}</span>
                </th>
              ))}
            </tr>
            <tr className="bg-muted/30">
              <th className="bg-card sticky left-0 z-10 border-r border-b border-[var(--border)] px-3 py-2"></th>
              {ALL_RESOURCES.flatMap((resource) =>
                ALL_ACTIONS.map((action) => (
                  <th
                    key={permKey(resource, action)}
                    className="border-l border-b border-[var(--border)] px-2 py-1 text-left text-[9px] font-medium text-muted-foreground"
                    style={{ writingMode: "vertical-rl" as const, height: 90 }}
                    title={permKey(resource, action)}
                  >
                    {action}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {ROLES.map((r) => {
              const grants = matrix[r] ?? new Set<string>();
              return (
                <tr key={r}>
                  <td className="bg-card sticky left-0 z-10 border-r border-b border-[var(--border)] px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-brand-navy font-serif text-xs font-semibold">{ROLE_LABELS[r]}</span>
                      <button type="button" className="text-brand-gold text-[10px] hover:underline" onClick={() => onEdit(r)}>
                        Edit
                      </button>
                    </div>
                  </td>
                  {ALL_RESOURCES.flatMap((resource) =>
                    ALL_ACTIONS.map((action) => {
                      if (!isApplicableCell(resource, action)) {
                        return (
                          <td key={`${r}-${resource}-${action}`} className="text-muted-foreground/40 border-l border-b border-[var(--border)] px-2 py-2 text-center text-xs">—</td>
                        );
                      }
                      const has = grants.has(permKey(resource, action));
                      return (
                        <td
                          key={`${r}-${resource}-${action}`}
                          className={cn("border-l border-b border-[var(--border)] px-2 py-2 text-center", has && "bg-brand-gold/8")}
                        >
                          {has ? (
                            <Check className="text-brand-gold mx-auto h-3 w-3" />
                          ) : (
                            <X className="text-muted-foreground/40 mx-auto h-3 w-3" />
                          )}
                        </td>
                      );
                    })
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// ACTIVITY LOG
// ────────────────────────────────────────────────────────────────────────────

// Wired to real `auth_audit_log` rows fetched server-side in users/page.tsx.
// Each event is one of the AuthAuditEvent vocabulary values (login_success,
// login_failed, mfa_challenge_*, password_changed, user_*, session_revoked,
// email_changed). RLS already restricts SELECT to is_admin(); the page
// itself also gates on Admin, so reaching this tab without permission is
// not possible from inside the app.

interface ActivityLogTabProps {
  events: AuditEventWithProfile[];
}

const EVENT_TONE: Record<string, "success" | "warn" | "danger" | "neutral"> = {
  login_success: "success",
  mfa_challenge_verified: "success",
  password_changed: "success",
  user_invited: "neutral",
  user_reactivated: "success",
  email_changed: "neutral",
  mfa_challenge_sent: "neutral",
  session_revoked: "warn",
  user_suspended: "warn",
  user_terminated: "danger",
  login_failed: "danger",
  mfa_challenge_failed: "danger",
};

function eventLabel(event: string): string {
  // "mfa_challenge_verified" → "Mfa Challenge Verified"
  return event
    .split("_")
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(" ");
}

function auditEventDisplayName(
  profile: AuditEventWithProfile["profile"],
  fallbackEmail: string | null
): string {
  if (profile) {
    const first = profile.first_name?.trim() ?? "";
    const last = profile.last_name?.trim() ?? "";
    const display = profile.display_name?.trim() ?? "";
    const composed = [first, last].filter(Boolean).join(" ");
    if (display) return display;
    if (composed) return composed;
    return profile.email;
  }
  return fallbackEmail ?? "—";
}

export function ActivityLogTab({ events }: ActivityLogTabProps) {
  const [search, setSearch] = useState("");
  const [eventFilter, setEventFilter] = useState<string>("all");

  const distinctEvents = useMemo(
    () => Array.from(new Set(events.map((e) => e.event))).sort(),
    [events]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (eventFilter !== "all" && e.event !== eventFilter) return false;
      if (!q) return true;
      const name = auditEventDisplayName(e.profile, e.email).toLowerCase();
      return (
        e.event.toLowerCase().includes(q) ||
        name.includes(q) ||
        (e.email?.toLowerCase().includes(q) ?? false) ||
        (e.ip?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [events, search, eventFilter]);

  return (
    <div className="space-y-3">
      <div className="bg-card flex flex-wrap items-center gap-3 rounded-lg border border-[var(--border)] p-3 shadow-sm">
        <Input
          placeholder="Search event, name, email, IP…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select
          value={eventFilter}
          onValueChange={(v) => setEventFilter(v ?? "all")}
        >
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Event" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All events</SelectItem>
            {distinctEvents.map((ev) => (
              <SelectItem key={ev} value={ev}>
                {eventLabel(ev)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground text-xs ml-auto">
          {filtered.length} of {events.length}{" "}
          {events.length === 1 ? "entry" : "entries"}
        </span>
      </div>

      <Card className="bg-card overflow-hidden p-0 shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-[11px] uppercase">Timestamp</TableHead>
              <TableHead className="text-[11px] uppercase">User</TableHead>
              <TableHead className="text-[11px] uppercase">Event</TableHead>
              <TableHead className="text-[11px] uppercase">IP</TableHead>
              <TableHead className="text-[11px] uppercase">Outcome</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-muted-foreground py-12 text-center text-xs"
                >
                  {events.length === 0
                    ? "No audit events recorded yet."
                    : "No events match the current filters."}
                </TableCell>
              </TableRow>
            )}
            {filtered.map((e) => {
              const tone = EVENT_TONE[e.event] ?? "neutral";
              const outcomeCls =
                tone === "success"
                  ? "bg-emerald-50 text-emerald-700"
                  : tone === "warn"
                  ? "bg-amber-50 text-amber-800"
                  : tone === "danger"
                  ? "bg-red-50 text-red-700"
                  : "bg-zinc-100 text-zinc-700";
              return (
                <TableRow key={e.id}>
                  <TableCell className="text-muted-foreground text-[11px] tabular-nums whitespace-nowrap">
                    {businessDateTime(e.created_at)}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="text-brand-charcoal font-medium">
                      {auditEventDisplayName(e.profile, e.email)}
                    </div>
                    {e.email &&
                      auditEventDisplayName(e.profile, null) !== e.email && (
                        <div className="text-muted-foreground text-[10px]">
                          {e.email}
                        </div>
                      )}
                  </TableCell>
                  <TableCell className="text-brand-charcoal text-xs">
                    {eventLabel(e.event)}
                  </TableCell>
                  <TableCell className="text-muted-foreground font-mono text-[11px]">
                    {e.ip ?? "—"}
                  </TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium",
                        outcomeCls
                      )}
                    >
                      {tone === "success"
                        ? "Success"
                        : tone === "warn"
                        ? "Warning"
                        : tone === "danger"
                        ? "Failed"
                        : "Info"}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// INVITATIONS
// ────────────────────────────────────────────────────────────────────────────

interface InvitationsTabProps {
  realUsers: DbProfile[];
}

export function InvitationsTab({ realUsers }: InvitationsTabProps) {
  const pending = useMemo(
    () => realUsers.filter((u) => u.status === "Invited"),
    [realUsers]
  );

  return (
    <Card className="bg-card overflow-hidden p-0 shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-[11px] uppercase">Email</TableHead>
            <TableHead className="text-[11px] uppercase">Name</TableHead>
            <TableHead className="text-[11px] uppercase">Role</TableHead>
            <TableHead className="text-[11px] uppercase">Sent</TableHead>
            <TableHead className="text-[11px] uppercase">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pending.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={5}
                className="text-muted-foreground py-12 text-center text-xs"
              >
                No pending invitations.
              </TableCell>
            </TableRow>
          )}
          {pending.map((i) => {
            const appRole = normalizeDbRole(i.role);
            return (
              <TableRow key={i.id}>
                <TableCell className="text-xs">{i.email}</TableCell>
                <TableCell className="text-muted-foreground text-xs">
                  {profileDisplayName(i)}
                </TableCell>
                <TableCell className="text-xs">
                  <span className="bg-brand-navy/10 text-brand-navy rounded px-1.5 py-0.5 text-[10px]">
                    {ROLE_LABELS[appRole]}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground text-xs tabular-nums">
                  {businessDate(i.created_at)}
                </TableCell>
                <TableCell>
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                    Awaiting password setup
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

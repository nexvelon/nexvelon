"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  Download,
  Edit3,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRole } from "@/lib/role-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { businessDate, formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ClientFormDrawer } from "./ClientFormDrawer";
import { BulkImportClientsDialog } from "./_components/BulkImportClientsDialog";
import { TIER_BADGE, initials } from "./_components/shared";
import {
  deleteClientAction,
  hardDeleteClientAction,
  listClientsAction,
} from "./actions";
import {
  sendClientInviteAction,
  listPendingClientsAction,
  deletePendingApplicationAction,
} from "./invite-actions";
import type { DbClient, DbClientWithCounts } from "@/lib/types/database";
import { Can } from "@/lib/role-context";
import { NoCreateReason } from "@/components/scope/NoCreateReason";

// FIX-1: dropped imports — getCurrentUserIsAdminAction (was used only by
// the Show-archived admin gate) and restoreClientAction (no longer
// exists). The functions themselves remain in actions.ts for any future
// admin-gated UI.

interface Props {
  clients: DbClientWithCounts[];
}

export function ClientsView({ clients }: Props) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  // Local source of truth, seeded from SSR props. Mutations refresh it
  // via listClientsAction. FIX-1: dropped the showArchived branch — the
  // list is always the full set (no soft-deleted rows exist).
  const [rows, setRows] = useState<DbClientWithCounts[]>(clients);
  const [confirmDelete, setConfirmDelete] = useState<DbClient | null>(null);
  const [deleting, setDeleting] = useState(false);
  // POLISH-45 — stage 2: type-to-confirm hard (permanent) delete.
  const [hardDeleteTarget, setHardDeleteTarget] = useState<DbClient | null>(null);
  const [hardConfirmText, setHardConfirmText] = useState("");
  const [hardDeleting, setHardDeleting] = useState(false);

  const reload = async () => {
    const r = await listClientsAction();
    if (r.ok) setRows(r.data);
    else toast.error(r.error);
  };

  // CL-9: the list owns the EDIT drawer only. Create now navigates to the
  // full-screen page at /clients/new. Per-client site / contact operations
  // live on /clients/[id]. The drawer state mirrors that narrowing — no
  // mode discriminator anymore, just an open flag + the client being edited.
  const [editDrawer, setEditDrawer] = useState<
    { open: false } | { open: true; client: DbClient }
  >({ open: false });

  // POLISH-3 — invite + pending-review (admin-gated). Pending clients are
  // fetched lazily when the tab is opened.
  const { role } = useRole();
  const isAdmin = role === "Admin";
  const [view, setView] = useState<"active" | "pending">("active");
  const [pendingRows, setPendingRows] = useState<DbClientWithCounts[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  // POLISH-38 — admin hard-delete of a pending application (confirm dialog).
  const [pendingDeleteTarget, setPendingDeleteTarget] =
    useState<DbClientWithCounts | null>(null);
  const [pendingDeleting, setPendingDeleting] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteSending, setInviteSending] = useState(false);

  const loadPending = async () => {
    setPendingLoading(true);
    const r = await listPendingClientsAction();
    if (r.ok) setPendingRows(r.data);
    else toast.error(r.error);
    setPendingLoading(false);
  };

  // POLISH-38 — hard-delete the pending application after confirmation, then
  // refresh the list.
  const confirmPendingDelete = async () => {
    if (!pendingDeleteTarget) return;
    setPendingDeleting(true);
    const r = await deletePendingApplicationAction(pendingDeleteTarget.id);
    setPendingDeleting(false);
    if (r.ok) {
      toast.success("Application deleted.");
      setPendingDeleteTarget(null);
      await loadPending();
    } else {
      toast.error(r.error);
    }
  };
  useEffect(() => {
    // Load the pending list/count once admin status is known (tab badge).
    if (isAdmin) loadPending();
  }, [isAdmin]);

  const sendInvite = () => {
    setInviteSending(true);
    sendClientInviteAction(inviteEmail).then((r) => {
      setInviteSending(false);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`Invite sent to ${inviteEmail.trim()}`);
      setInviteEmail("");
      setInviteOpen(false);
    });
  };

  const InviteButton = isAdmin ? (
    <>
      {/* POLISH-61 — admin bulk client importer (one xlsx, many clients). */}
      <BulkImportClientsDialog />
      <button
        type="button"
        onClick={() => setInviteOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md border bg-card px-3.5 py-2 text-[12px] font-medium tracking-wide hover:bg-muted/40"
        style={{ borderColor: "var(--brand-border)", color: "var(--brand-text)" }}
      >
        <UserPlus className="h-3.5 w-3.5" />
        Invite new client
      </button>
    </>
  ) : null;

  const Tabs = isAdmin ? (
    <div className="flex items-center gap-1">
      {(["active", "pending"] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => setView(v)}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            view === v
              ? "bg-brand-navy text-white"
              : "text-brand-charcoal hover:bg-muted"
          )}
        >
          {v === "active" ? "Active" : `Pending Review (${pendingRows.length})`}
        </button>
      ))}
    </div>
  ) : null;

  const inviteDialog = (
    <Dialog open={inviteOpen} onOpenChange={(o) => !inviteSending && setInviteOpen(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-serif">Invite a new client</DialogTitle>
          <DialogDescription>
            We&apos;ll email a secure onboarding link (client form, site form, and
            two T&amp;Cs to sign). They can complete it across multiple sessions.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <label className="text-xs text-muted-foreground">Client email</label>
          <Input
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="contact@client.com"
            onKeyDown={(e) => {
              if (e.key === "Enter" && inviteEmail.trim()) sendInvite();
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setInviteOpen(false)} disabled={inviteSending}>
            Cancel
          </Button>
          <Button onClick={sendInvite} disabled={inviteSending || !inviteEmail.trim()}>
            {inviteSending ? "Sending…" : "Send invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const pendingBody = (
    <div className="space-y-4">
      <p className="nx-eyebrow-soft">
        Awaiting review · {pendingRows.length}
      </p>
      {pendingLoading ? (
        <Card className="bg-card p-6 text-center text-xs text-muted-foreground">
          Loading…
        </Card>
      ) : pendingRows.length === 0 ? (
        <Card className="bg-card p-6 text-center text-xs text-muted-foreground">
          No clients awaiting review. Invited clients appear here after they
          submit their onboarding.
        </Card>
      ) : (
        <ul className="space-y-2">
          {pendingRows.map((c) => (
            <li key={c.id} className="flex items-stretch gap-2">
              {/* Whole row opens the full Submission Detail review page. */}
              <button
                type="button"
                onClick={() => router.push(`/clients/pending/${c.id}`)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40"
                style={{ borderColor: "var(--brand-border)" }}
              >
                <div className="min-w-0 flex-1">
                  <span className="text-brand-navy block truncate text-sm font-semibold">
                    {c.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-[11px]">
                    {c.portal_contact_email ?? c.legal_name ?? "—"}
                    {c.invited_at
                      ? ` · submitted ${businessDate(c.invited_at)}`
                      : ""}
                  </span>
                </div>
                <span className="text-brand-gold shrink-0 text-xs font-medium">
                  Review →
                </span>
              </button>
              {/* POLISH-38 — admin-only hard delete (confirmation dialog). */}
              {role === "Admin" && (
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0 self-stretch border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700"
                  onClick={() => setPendingDeleteTarget(c)}
                >
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const filtered = useMemo(() => {
    if (!search.trim()) return rows;
    const q = search.toLowerCase();
    return rows.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.legal_name?.toLowerCase().includes(q) ?? false) ||
        (c.client_code?.toLowerCase().includes(q) ?? false)
    );
  }, [rows, search]);

  // ─── Empty state ─────────────────────────────────────────────────────────
  // FIX-1: rows.length IS activeCount now (no soft-deleted rows exist).
  const activeCount = rows.length;

  if (rows.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="0 active clients"
          title="Clients"
          actions={InviteButton}
        />
        {Tabs}
        {view === "pending" ? (
          pendingBody
        ) : (
        <Card className="border-dashed py-16 text-center" style={{ background: "var(--brand-card)" }}>
          <div
            className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full"
            style={{
              border: "1px solid color-mix(in oklab, var(--brand-accent) 50%, transparent)",
            }}
          >
            <Building2 className="h-6 w-6" style={{ color: "var(--brand-accent)" }} />
          </div>
          <p className="nx-eyebrow mb-2">Clients module</p>
          <h2
            className="font-serif text-3xl tracking-tight"
            style={{ color: "var(--brand-primary)" }}
          >
            No clients yet
          </h2>
          <p className="nx-subtitle mx-auto mt-2 max-w-md text-sm">
            Add your first client to start tracking sites, contacts, and
            service history. Everything you add is stored in Supabase.
          </p>
          <button
            type="button"
            onClick={() => router.push("/clients/new")}
            className="mt-6 inline-flex items-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold tracking-wide shadow-sm transition-shadow hover:shadow-md"
            style={{
              background: "var(--brand-accent)",
              color: "var(--brand-primary)",
              fontFamily: "var(--brand-font-serif), serif",
            }}
          >
            <Plus className="h-4 w-4" />
            Add your first client
          </button>
        </Card>
        )}

        {inviteDialog}
        {/* CL-9: empty-state has no rows → no edit drawer to render here. */}
      </div>
    );
  }

  // ─── Populated state ─────────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${activeCount} active client${activeCount === 1 ? "" : "s"}`}
        title="Clients"
        actions={
          <>
            <button
              type="button"
              onClick={() => toast.info("Export not implemented yet.")}
              className="inline-flex items-center gap-1.5 rounded-md border bg-card px-3.5 py-2 text-[12px] font-medium tracking-wide hover:bg-muted/40"
              style={{
                borderColor: "var(--brand-border)",
                color: "var(--brand-text)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
            {InviteButton}
            <Can resource="clients" action="create" fallback={<NoCreateReason what="clients" />}>
              <button
                type="button"
                onClick={() => router.push("/clients/new")}
                className="inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-[12px] font-medium tracking-wide text-white"
                style={{ background: "var(--brand-primary)" }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add client
              </button>
            </Can>
          </>
        }
      />

      {Tabs}

      {view === "pending" ? (
        pendingBody
      ) : (
      <div className="space-y-4">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            placeholder="Search clients…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center justify-between">
          <p className="nx-eyebrow-soft">
            A–Z · {filtered.length} of {rows.length}
          </p>
          {/* FIX-1: dropped the admin-gated "Show archived" toggle — the
              hard-delete model has no archived state to surface. */}
        </div>

        <ul className="space-y-2">
          {filtered.map((c) => (
            <ClientRow
              key={c.id}
              client={c}
              active={false}
              onSelect={() => router.push(`/clients/${c.id}`)}
              onEdit={() => setEditDrawer({ open: true, client: c })}
              onDelete={() => setConfirmDelete(c)}
            />
          ))}
        </ul>
      </div>
      )}

      {inviteDialog}

      {editDrawer.open && (
        <ClientFormDrawer
          open
          onClose={() => setEditDrawer({ open: false })}
          mode={{ kind: "edit", client: editDrawer.client }}
        />
      )}

      {/* POLISH-45 — STAGE 1: choose Archive (default) vs Permanently Delete. */}
      <Dialog
        open={!!confirmDelete}
        onOpenChange={(o) => {
          if (!o && !deleting) setConfirmDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-serif">Delete this client?</DialogTitle>
            <DialogDescription>Choose how you want to handle this client:</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs leading-relaxed text-muted-foreground">
            <p>
              <span className="font-semibold text-emerald-700">Archive:</span> The
              client will be hidden from your client list. All their sites, quotes,
              invoices, and other records will be preserved and remain visible in
              their respective lists (marked as belonging to an archived client).{" "}
              <span className="font-medium">Recommended.</span>
            </p>
            <p>
              <span className="font-semibold text-red-700">Permanently delete:</span>{" "}
              The client AND every site, quote, invoice, job, contact, inventory
              record, and attachment belonging to them will be PERMANENTLY DELETED.
              This cannot be undone and removes all historical records of this client
              from the system. Use only if you are absolutely certain you want no
              trace of this client.
            </p>
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              disabled={deleting}
              className="text-muted-foreground hover:bg-muted rounded-md px-3 py-2 text-xs font-medium disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                // Move to stage 2; carry the target over.
                setHardDeleteTarget(confirmDelete);
                setHardConfirmText("");
                setConfirmDelete(null);
              }}
              disabled={deleting}
              className="rounded-md border border-red-300 px-4 py-2 text-xs font-semibold tracking-wide text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
            >
              Permanently Delete
            </button>
            <button
              type="button"
              onClick={performDeleteClient}
              disabled={deleting}
              className="rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold tracking-wide text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              {deleting ? "Archiving…" : "Archive"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* POLISH-45 — STAGE 2: irreversible hard delete, type-to-confirm. */}
      <Dialog
        open={!!hardDeleteTarget}
        onOpenChange={(o) => {
          if (!o && !hardDeleting) {
            setHardDeleteTarget(null);
            setHardConfirmText("");
          }
        }}
      >
        <DialogContent>
          {(() => {
            const expected =
              (hardDeleteTarget?.legal_name?.trim() ||
                hardDeleteTarget?.name?.trim() ||
                "");
            const matches = hardConfirmText.trim() === expected && expected !== "";
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="font-serif text-red-700">
                    PERMANENTLY DELETE {expected || "this client"}?
                  </DialogTitle>
                  <DialogDescription>This action is IRREVERSIBLE.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3 text-xs leading-relaxed text-muted-foreground">
                  <p>The following will be permanently deleted:</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    <li>The client record</li>
                    <li>All sites belonging to this client</li>
                    <li>All quotes, quote items, and quote attachments</li>
                    <li>All invoices and invoice items</li>
                    <li>All jobs / projects (if any)</li>
                    <li>All contacts</li>
                    <li>All inventory records at this client&apos;s sites</li>
                    <li>All file attachments (signed onboarding PDFs, etc.)</li>
                  </ul>
                  <p>
                    <span className="font-medium">Records preserved:</span> audit
                    logs / activity history (for legal compliance).
                  </p>
                  <p>
                    To confirm, type the client&apos;s legal name below:
                    <br />
                    <span className="font-mono text-[11px] text-brand-navy">
                      {expected}
                    </span>
                  </p>
                  <Input
                    value={hardConfirmText}
                    onChange={(e) => setHardConfirmText(e.target.value)}
                    disabled={hardDeleting}
                    placeholder="Type the legal name exactly"
                    autoComplete="off"
                  />
                </div>
                <DialogFooter>
                  <button
                    type="button"
                    onClick={() => {
                      setHardDeleteTarget(null);
                      setHardConfirmText("");
                    }}
                    disabled={hardDeleting}
                    className="text-muted-foreground hover:bg-muted rounded-md px-3 py-2 text-xs font-medium disabled:opacity-60"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={performHardDeleteClient}
                    disabled={!matches || hardDeleting}
                    className="rounded-md bg-red-600 px-4 py-2 text-xs font-semibold tracking-wide text-white shadow-sm transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {hardDeleting ? "Deleting…" : "Permanently Delete"}
                  </button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* POLISH-38 — confirm hard-delete of a pending application. */}
      <Dialog
        open={!!pendingDeleteTarget}
        onOpenChange={(o) => {
          if (!o && !pendingDeleting) setPendingDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-serif">
              Delete this pending application?
            </DialogTitle>
            <DialogDescription>
              This will permanently delete the application and all associated
              data, including signed T&amp;Cs, form PDFs, and signature images.
              This action cannot be undone. Are you sure?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setPendingDeleteTarget(null)}
              disabled={pendingDeleting}
              className="text-muted-foreground hover:bg-muted rounded-md px-3 py-2 text-xs font-medium disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirmPendingDelete}
              disabled={pendingDeleting}
              className="rounded-md bg-red-600 px-4 py-2 text-xs font-semibold tracking-wide text-white shadow-sm transition-colors hover:bg-red-700 disabled:opacity-60"
            >
              {pendingDeleting ? "Deleting…" : "Delete"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );

  // ─── Delete handler ──────────────────────────────────────────────────────
  // FIX-1: restore handler removed (no soft-deleted state to restore from).
  function performDeleteClient() {
    if (!confirmDelete) return;
    const c = confirmDelete;
    setDeleting(true);
    deleteClientAction(c.id).then((r) => {
      setDeleting(false);
      if (r.ok) {
        setConfirmDelete(null);
        toast.success("Client archived. Related sites, quotes, and jobs are preserved.");
        void reload();
        router.refresh();
      } else if (r.code === "not_found") {
        // POLISH-43 — the row is already gone (stale list). Self-heal: close the
        // dialog and refresh rather than leaving a vague error on screen.
        setConfirmDelete(null);
        toast.error(r.error);
        void reload();
        router.refresh();
      } else {
        // Keep the modal open + Delete button enabled so the user can retry.
        toast.error(r.error);
      }
    });
  }

  // POLISH-45 — STAGE 2: permanent (hard) delete after type-to-confirm.
  function performHardDeleteClient() {
    if (!hardDeleteTarget) return;
    const c = hardDeleteTarget;
    setHardDeleting(true);
    hardDeleteClientAction(c.id, hardConfirmText).then((r) => {
      setHardDeleting(false);
      if (r.ok) {
        setHardDeleteTarget(null);
        setHardConfirmText("");
        toast.success("Client and all related records permanently deleted.");
        void reload();
        router.refresh();
      } else {
        // Keep stage 2 open so the user can correct the name / retry.
        toast.error(r.error);
      }
    });
  }
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function ClientRow({
  client,
  active,
  onSelect,
  onEdit,
  onDelete,
}: {
  client: DbClientWithCounts;
  active: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const tier = client.tier;
  const badge = tier ? TIER_BADGE[tier] : TIER_BADGE.Bronze;

  return (
    <li className="group">
      <div
        className={cn(
          "relative flex w-full items-center gap-3 rounded-md border bg-card p-3 transition-shadow",
          active ? "shadow-md ring-1" : "hover:shadow-sm"
        )}
        style={{
          borderColor: active
            ? "color-mix(in oklab, var(--brand-accent) 60%, transparent)"
            : "var(--brand-border)",
          ["--tw-ring-color" as string]: "var(--brand-accent)",
        }}
      >
        <button
          type="button"
          onClick={onSelect}
          className="flex flex-1 items-center gap-3 text-left"
        >
          <span
            className="flex h-9 w-9 items-center justify-center rounded-sm font-mono text-[10px] font-bold tracking-widest"
            style={{
              background: active ? "var(--brand-primary)" : "var(--brand-muted)",
              color: active ? "var(--brand-bg)" : "var(--brand-primary)",
            }}
          >
            {initials(client.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p
              className="font-serif text-sm font-medium leading-tight truncate"
              style={{ color: "var(--brand-primary)" }}
            >
              {client.name}
            </p>
            <p className="text-muted-foreground mt-0.5 truncate text-[11px]">
              {client.type ?? "—"} · {client.site_count} site
              {client.site_count === 1 ? "" : "s"} ·{" "}
              <span className="text-brand-charcoal font-medium">
                {formatCurrency(client.lifetime_value)}
              </span>
            </p>
          </div>
        </button>
        {tier && (
          <span
            className="flex h-6 w-6 items-center justify-center rounded-sm font-mono text-[10px] font-bold"
            style={{ background: badge.bg, color: badge.text }}
            title={tier}
          >
            {badge.label}
          </span>
        )}
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            className="text-muted-foreground hover:bg-muted hover:text-brand-charcoal rounded p-1"
            aria-label="Edit"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Row actions"
              className="text-muted-foreground hover:bg-muted hover:text-brand-charcoal inline-flex items-center justify-center rounded p-1"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* FIX-1: dropped the archived/Restore branch — hard-delete
                  model has no archived state. */}
              <DropdownMenuItem
                onClick={onDelete}
                className="text-red-600 data-highlighted:text-red-600"
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" />
                Delete client
              </DropdownMenuItem>
              {/* Future row actions (Duplicate, …) slot in here without
                  restructuring the menu. */}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </li>
  );
}

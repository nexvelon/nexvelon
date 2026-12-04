"use client";

// MOVE-1 (CHANGE 6) — universal Move / Assign dialog. Destination is EITHER:
//   (a) a location  — pick a Warehouse / Truck from stock_locations, or
//   (b) a job       — search by PROJECT NUMBER or SITE NAME, pick the project,
//                     then pick its cost-center.
// Plus a quantity (partial moves split the source) and an optional note. There
// is NO way to land stock on a bare site — jobs are cost-centers only.

import { useEffect, useMemo, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";
import { moveStockAction } from "@/app/(app)/inventory/movement-actions";
import { createPickupSlipAction } from "@/app/(app)/inventory/actions";
import { PickupSlipSignatureDialog } from "@/components/modules/inventory/PickupSlipSignatureDialog";
import {
  listProjectsAction,
  getProjectByIdAction,
} from "@/app/(app)/projects/actions";
import type {
  DbInventoryStock,
  DbStockLocation,
  DbProjectCostCenter,
} from "@/lib/types/database";
import type { ProjectListRow } from "@/lib/api/projects";
import { isRefusal } from "@/lib/permissions/refusal";

type DestMode = "location" | "job";

export function MoveAssignDialog({
  productId,
  unit,
  locations,
  open,
  onOpenChange,
  onMoved,
}: {
  productId: string;
  // SEC-1 — per-lot cost may be redacted to null on the wire; this dialog never
  // reads unit_cost, so it accepts the redacted shape.
  unit: (Omit<DbInventoryStock, "unit_cost"> & { unit_cost: number | null }) | null;
  locations: DbStockLocation[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved: () => void;
}) {
  const [mode, setMode] = useState<DestMode>("location");
  const [locationId, setLocationId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  // INV-3 — pickup-slip follow-up when stock is issued to a truck. `phase`
  // gates which surface is shown; we defer onMoved() (which unmounts this
  // dialog via the parent clearing `unit`) until the slip flow finishes.
  type Phase = "form" | "offer" | "slip";
  const [phase, setPhase] = useState<Phase>("form");
  const [creatingSlip, setCreatingSlip] = useState(false);
  const [moved, setMoved] = useState<{
    movedStockId: string;
    quantity: number;
    recipientId: string;
    recipientName: string;
  } | null>(null);
  const [slip, setSlip] = useState<{
    slipId: string;
    slipNumber: string;
    unsignedPdfUrl: string | null;
  } | null>(null);

  // Job picker state.
  const [projects, setProjects] = useState<ProjectListRow[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectId, setProjectId] = useState("");
  const [costCenters, setCostCenters] = useState<DbProjectCostCenter[]>([]);
  const [costCenterId, setCostCenterId] = useState("");
  const [loadingCcs, setLoadingCcs] = useState(false);

  // Reset + seed when (re)opened for a unit.
  useEffect(() => {
    if (open && unit) {
      setMode("location");
      setLocationId("");
      setQuantity(String(unit.quantity));
      setNote("");
      setProjectSearch("");
      setProjectId("");
      setCostCenters([]);
      setCostCenterId("");
      setPhase("form");
      setMoved(null);
      setSlip(null);
    }
  }, [open, unit]);

  // Load projects once when the job tab is first used.
  useEffect(() => {
    if (mode !== "job" || projects.length > 0) return;
    let active = true;
    listProjectsAction()
      .then((rows) => {
        if (active && !isRefusal(rows)) setProjects(rows);
      })
      .catch(() => {
        /* leave empty */
      });
    return () => {
      active = false;
    };
  }, [mode, projects.length]);

  // Load cost-centers when a project is picked.
  useEffect(() => {
    if (!projectId) {
      setCostCenters([]);
      setCostCenterId("");
      return;
    }
    let active = true;
    setLoadingCcs(true);
    getProjectByIdAction(projectId)
      .then((detail) => {
        if (!active) return;
        setCostCenters(detail && !isRefusal(detail) ? detail.costCenters : []);
        setCostCenterId("");
      })
      .catch(() => {
        if (active) setCostCenters([]);
      })
      .finally(() => {
        if (active) setLoadingCcs(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects.slice(0, 20);
    return projects
      .filter((p) =>
        `${p.project_number} ${p.title ?? ""} ${p.client_name ?? ""} ${
          p.site_name ?? ""
        }`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 20);
  }, [projects, projectSearch]);

  if (!unit) return null;

  const max = Number(unit.quantity);
  const qtyNum = Number(quantity);
  const qtyValid = Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= max;

  const destReady =
    mode === "location" ? locationId !== "" : costCenterId !== "";

  function handleSubmit() {
    if (!unit) return;
    if (!qtyValid) {
      toast.error(`Quantity must be between 1 and ${max}.`);
      return;
    }
    if (!destReady) {
      toast.error(
        mode === "location" ? "Pick a destination location." : "Pick a cost-center."
      );
      return;
    }
    const destination =
      mode === "location"
        ? ({ kind: "location", locationId } as const)
        : ({ kind: "job", costCenterId } as const);

    // Is this a "warehouse → truck" issue? Only truck destinations offer a
    // pickup slip (the current model has no direct tech/sub move target — a
    // truck's holder_name is the tech/sub it's assigned to).
    const destLocation =
      mode === "location" ? locations.find((l) => l.id === locationId) : undefined;
    const isTruck = destLocation?.location_type === "truck";

    startTransition(async () => {
      const result = await moveStockAction({
        productId,
        stockId: unit.id,
        quantity: qtyNum,
        destination,
        note: note.trim() || null,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        `Moved ${result.data.quantity} to ${result.data.toLabel}${
          result.data.split ? " (split)" : ""
        }`
      );
      if (isTruck && destLocation) {
        // Offer a pickup slip; hold this dialog open (don't call onMoved yet).
        setMoved({
          movedStockId: result.data.movedStockId,
          quantity: result.data.quantity,
          recipientId: destLocation.id,
          recipientName:
            destLocation.holder_name?.trim() || destLocation.name,
        });
        setPhase("offer");
        return;
      }
      onMoved();
    });
  }

  // Finish the whole flow: refresh the parent + close (unmounts this dialog).
  function finish() {
    onMoved();
  }

  async function createSlip() {
    if (!moved) return;
    setCreatingSlip(true);
    const res = await createPickupSlipAction({
      recipientType: "truck",
      recipientId: moved.recipientId,
      recipientName: moved.recipientName,
      notes: note.trim() || null,
      stockAssignments: [
        { stockId: moved.movedStockId, quantity: moved.quantity },
      ],
    });
    setCreatingSlip(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setSlip({
      slipId: res.data.slipId,
      slipNumber: res.data.slipNumber,
      unsignedPdfUrl: res.data.signedUrl,
    });
    setPhase("slip");
  }

  return (
    <>
    <Dialog open={open && phase !== "slip"} onOpenChange={onOpenChange}>
      {phase === "offer" ? (
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create pickup slip?</DialogTitle>
            <DialogDescription>
              {moved
                ? `Generate a signed pickup slip for the ${moved.quantity} unit(s) issued to ${moved.recipientName}.`
                : "Generate a signed pickup slip for this transfer."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={finish}
              disabled={creatingSlip}
            >
              Not now
            </Button>
            <Button type="button" onClick={createSlip} disabled={creatingSlip}>
              {creatingSlip ? "Creating…" : "Create pickup slip"}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : (
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Move / Assign stock</DialogTitle>
          <DialogDescription>
            Relocate this stock to a warehouse, a truck, or a job&rsquo;s
            cost-center. Moving part of the quantity splits the row.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Destination type toggle */}
          <div className="bg-muted/40 inline-flex gap-1 rounded-lg border p-1">
            {(["location", "job"] as DestMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  mode === m
                    ? "bg-brand-navy text-white"
                    : "text-muted-foreground hover:bg-muted hover:text-brand-charcoal"
                )}
              >
                {m === "location" ? "Warehouse / Truck" : "Job (cost-center)"}
              </button>
            ))}
          </div>

          {mode === "location" ? (
            <div className="space-y-1.5">
              <Label className="text-xs">Destination location</Label>
              <Select value={locationId} onValueChange={(v) => setLocationId(v ?? "")}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a warehouse or truck…" />
                </SelectTrigger>
                <SelectContent>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.location_type === "truck" && l.holder_name
                        ? `${l.name} — ${l.holder_name}`
                        : l.name}
                      {l.location_type === "truck" ? " (truck)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Find project (number or site)</Label>
                <div className="relative">
                  <Search className="text-muted-foreground absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
                  <Input
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="P-number, site, or client…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <div className="max-h-40 overflow-y-auto rounded-md border border-[var(--border)]">
                  {filteredProjects.length === 0 ? (
                    <p className="text-muted-foreground p-3 text-xs">
                      No matching projects.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {filteredProjects.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => setProjectId(p.id)}
                            className={cn(
                              "flex w-full flex-col items-start px-3 py-1.5 text-left text-xs hover:bg-muted",
                              projectId === p.id && "bg-muted"
                            )}
                          >
                            <span className="text-brand-navy font-mono font-semibold">
                              {p.project_number}
                            </span>
                            <span className="text-muted-foreground">
                              {p.title || "—"}
                              {p.site_name ? ` · ${p.site_name}` : ""}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {projectId && (
                <div className="space-y-1.5">
                  <Label className="text-xs">Cost-center</Label>
                  {loadingCcs ? (
                    <p className="text-muted-foreground text-xs">Loading…</p>
                  ) : costCenters.length === 0 ? (
                    <p className="text-muted-foreground text-xs">
                      This project has no cost-centers.
                    </p>
                  ) : (
                    <Select
                      value={costCenterId}
                      onValueChange={(v) => setCostCenterId(v ?? "")}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select a cost-center…" />
                      </SelectTrigger>
                      <SelectContent>
                        {costCenters.map((cc) => (
                          <SelectItem key={cc.id} value={cc.id}>
                            {cc.name}
                            {cc.contract_value
                              ? ` · ${formatCurrency(Number(cc.contract_value))}`
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Quantity + note */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">
                Quantity <span className="text-muted-foreground">(max {max})</span>
              </Label>
              <Input
                type="number"
                min="1"
                max={max}
                step="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Note (optional)</Label>
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Reason / reference…"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={pending || !qtyValid || !destReady}
          >
            {pending ? "Moving…" : "Move / Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
      )}
    </Dialog>

    {phase === "slip" && slip && moved && (
      <PickupSlipSignatureDialog
        open
        onOpenChange={(next) => {
          // Closing the slip dialog finishes the whole flow (refresh + close).
          if (!next) finish();
        }}
        slipId={slip.slipId}
        slipNumber={slip.slipNumber}
        recipientName={moved.recipientName}
        unsignedPdfUrl={slip.unsignedPdfUrl}
      />
    )}
    </>
  );
}

"use client";

// INV-2d / INV-3b — interactive product detail. Read view of the catalog
// fields with Edit (swaps in the shared ProductForm) and Delete (friendly
// RESTRICT error surfaced as a toast). Below: the product's stock units with
// per-unit lifecycle actions —
//   • in_stock  → Mark consumed · Mark retired · Delete
//   • allocated → Return to stock · Delete (no consume/retire — return first)
//   • consumed/retired → Restore to stock · Delete
// ASSIGN-LOCK (item 16a): assigning a part DIRECTLY to a site is removed — a
// part may only sit on a quote (unallocated) for now; job / cost-center
// assignment arrives with the movement ledger (Batch D). Historically
// site-allocated rows still display their site name (read-only) and can still
// be returned to stock. unit_cost is gated behind inventory:viewCost.

import { StockAdjustmentsPanel } from "@/components/modules/inventory/StockAdjustmentsPanel";
import type { StockAdjustment } from "@/lib/api/stock-adjustments";
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProductForm } from "@/components/modules/inventory/ProductForm";
import { ReceiveStockForm } from "@/components/modules/inventory/ReceiveStockForm";
import { AddStockForm } from "@/components/modules/inventory/AddStockForm";
import { MoveAssignDialog } from "@/components/modules/inventory/MoveAssignDialog";
import { MarkDeliveredDialog } from "@/components/modules/inventory/MarkDeliveredDialog";
import { AdjustStockDialog } from "@/components/modules/inventory/AdjustStockDialog";
import { MovementHistory } from "@/components/modules/inventory/MovementHistory";
import { PickupSlipsPanel } from "@/components/modules/inventory/PickupSlipsPanel";
import {
  EditReceivedBatchDialog,
  type ReceivedBatch,
} from "@/components/modules/inventory/EditReceivedBatchDialog";
import {
  ReorderDialog,
  type ReorderPart,
} from "@/components/modules/inventory/ReorderDialog";
import {
  markInstalledAction,
  markLostAction,
  markReturnedAction,
  markConsumedAction,
  deleteReceivedBatchRowsAction,
} from "@/app/(app)/inventory/movement-actions";
import { productImagePublicUrl } from "@/lib/product-image-url";
import { AttachmentsSection } from "@/components/modules/attachments/AttachmentsSection";
import { ActivitySection } from "@/components/activity/ActivityTimeline";
import { EditStockUnitForm } from "@/components/modules/inventory/EditStockUnitForm";
import {
  deleteProductAction,
  deleteReceivedPurchaseOrderAction,
  deleteStockUnitAction,
  returnUnitAction,
  updateStockUnitAction,
} from "@/app/(app)/inventory/actions";
import { useRole } from "@/lib/role-context";
import { hasPermission } from "@/lib/permissions";
import { isSerializedProduct } from "@/lib/inventory-serial";
import { businessDate, formatCurrency, formatNumber } from "@/lib/format";
import type { ProductPurchaseHistoryRow } from "@/lib/api/purchase-orders";
import type { InvoiceListRow } from "@/lib/api/invoices";
import { STATUS_TONE } from "@/components/modules/invoices/shared";
import type {
  DbInventoryProduct,
  DbInventoryStock,
  DbSiteWithClient,
  DbStockLocation,
  DbStockMovement,
  InventoryStockStatus,
} from "@/lib/types/database";

// SEC-1 — a stock row whose per-lot cost may be redacted to null.
type RedactedStockRow = Omit<DbInventoryStock, "unit_cost"> & { unit_cost: number | null };

export function ProductDetailClient({
  product,
  stock,
  sites,
  poHistory,
  locations,
  movements,
  adjustments = [],
  currentLabels,
  invoices,
  categoryPath,
  highlightStockId,
}: {
  product: DbInventoryProduct;
  // SEC-1 — cost fields arrive null when the caller lacks inventory:viewCost.
  stock: RedactedStockRow[];
  sites: DbSiteWithClient[];
  poHistory: (Omit<ProductPurchaseHistoryRow, "unit_cost"> & {
    unit_cost: number | null;
  })[];
  locations: DbStockLocation[];
  movements: DbStockMovement[];
  /** PERM-GRANULAR-1 — manual adds / removals / receipt reversals, with who, when, why. */
  adjustments?: StockAdjustment[];
  currentLabels: Record<string, string>;
  invoices: InvoiceListRow[];
  // POLISH-12 — resolved category-tree path (root→leaf names); [] when the part
  // has no category_id (legacy-only or uncategorized).
  categoryPath: string[];
  // INV-2: stock id to scroll to + pulse (from the serial-search deep link).
  highlightStockId?: string | null;
}) {
  const router = useRouter();
  const { role } = useRole();
  const showCost = hasPermission(role, "inventory", "viewCost");
  // PARTS-1: deleting a part is gated; the server action enforces the same.
  const canDelete = hasPermission(role, "inventory", "delete");
  // PERM-GRANULAR-1 Step 3b — each stock task is its own switch.
  const canAddStock = hasPermission(role, "inventory", "adjustStock");
  const canReverseReceipt = hasPermission(role, "inventory", "reverseReceipt");
  // MOVE-1: moving/assigning stock is an operational op (Admin + PM).
  const canMove = hasPermission(role, "inventory", "edit");
  // SERIAL-1: serialized parts intake one row per unit, each with a serial.
  const isSerialized = isSerializedProduct(product);
  // REORDER-1: offer Reorder when at/below the reorder point (PO-create gate).
  const canReorder = hasPermission(role, "inventory", "create");
  const [reorderOpen, setReorderOpen] = useState(false);

  const [editing, setEditing] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [addStockOpen, setAddStockOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<RedactedStockRow | null>(null);
  // CUSTODY-1: the unit whose Mark-Delivered dialog is open.
  const [deliverTarget, setDeliverTarget] = useState<string | null>(null);
  // PART-FIX-1: the unit whose Adjust-qty dialog is open.
  const [adjustTarget, setAdjustTarget] = useState<RedactedStockRow | null>(null);
  const [deleting, startDelete] = useTransition();
  const [unitPending, startUnitAction] = useTransition();

  // ASSIGN-LOCK: site-direct allocation is removed. `siteById` is retained
  // only to label historically site-allocated rows (read-only display).
  const siteById = new Map(sites.map((s) => [s.id, s]));

  const onHand = stock
    .filter((s) => s.status === "in_stock")
    .reduce((n, s) => n + s.quantity, 0);

  // C-2b: group stock units by unit cost (cheapest first). Each group surfaces
  // unallocated qty (what's available, not on a job) as the headline number,
  // total qty, and the PO #(s) present; expanding reveals the individual units.
  const costGroups = useMemo(() => {
    // Cost-leak fix — a lot's cost can be null (redacted: stock on a project read
    // without projects:viewCost); those group under "—", never under $0.
    const map = new Map<number | null, RedactedStockRow[]>();
    for (const s of stock) {
      const c = s.unit_cost == null ? null : Number(s.unit_cost);
      const arr = map.get(c) ?? [];
      arr.push(s);
      map.set(c, arr);
    }
    return Array.from(map.entries())
      .map(([unitCost, units]) => ({
        unitCost,
        unallocatedQty: units
          .filter((u) => u.status === "in_stock")
          .reduce((n, u) => n + u.quantity, 0),
        totalQty: units.reduce((n, u) => n + u.quantity, 0),
        poNumbers: Array.from(
          new Set(
            units
              .map((u) => u.po_number)
              .filter((p): p is string => !!p && p.trim() !== "")
          )
        ),
        units,
      }))
      .sort((a, b) =>
        a.unitCost == null ? 1 : b.unitCost == null ? -1 : a.unitCost - b.unitCost
      );
  }, [stock]);

  const [expandedCosts, setExpandedCosts] = useState<Record<string, boolean>>({});
  const [editingUnit, setEditingUnit] = useState<RedactedStockRow | null>(null);
  const toggleCost = (key: string) =>
    setExpandedCosts((s) => ({ ...s, [key]: !s[key] }));

  // INV-2 — serial-search deep link. Expand the cost group holding the target
  // unit, scroll it into view, and pulse it briefly. `highlightActive` drives
  // the row styling and self-clears after the pulse.
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);
  const [highlightActive, setHighlightActive] = useState<boolean>(
    !!highlightStockId
  );
  useEffect(() => {
    if (!highlightStockId) return;
    const group = costGroups.find((g) =>
      g.units.some((u) => u.id === highlightStockId)
    );
    if (group) {
      setExpandedCosts((s) => ({ ...s, [String(group.unitCost)]: true }));
    }
    setHighlightActive(true);
  }, [highlightStockId, costGroups]);
  useEffect(() => {
    if (!highlightStockId || !highlightActive) return;
    const el = highlightRowRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = setTimeout(() => setHighlightActive(false), 2600);
    return () => clearTimeout(t);
  }, [highlightStockId, highlightActive, expandedCosts]);

  // FIX-BATCH-O: group rows by their receive batch (one intake = one batch).
  const batches = useMemo(() => {
    const map = new Map<string, RedactedStockRow[]>();
    for (const s of stock) {
      if (!s.receive_batch_id) continue;
      const arr = map.get(s.receive_batch_id) ?? [];
      arr.push(s);
      map.set(s.receive_batch_id, arr);
    }
    return [...map.entries()]
      .map(([batchId, rows]) => {
        const units = rows.map((r) => {
          const inUse =
            r.status !== "in_stock" ||
            (r.custody_status ?? "in_stock") !== "in_stock";
          return {
            id: r.id,
            serial: r.serial_number,
            quantity: Number(r.quantity),
            inUse,
            statusLabel:
              r.status !== "in_stock"
                ? r.status.replace("_", " ")
                : (r.custody_status ?? "in_stock").replace("_", " "),
          };
        });
        const totalQty = units.reduce((n, u) => n + u.quantity, 0);
        return {
          batchId,
          serialized: isSerialized,
          poNumber: rows.find((r) => r.po_number)?.po_number ?? null,
          createdAt: rows[0].created_at,
          unitCost: rows[0].unit_cost == null ? null : Number(rows[0].unit_cost),
          totalQty,
          units,
          stockIds: rows.map((r) => r.id),
          anyInUse: units.some((u) => u.inUse),
          isSingleBulk:
            !isSerialized && rows.length === 1 && Number(rows[0].quantity) > 1,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [stock, isSerialized]);
  const [editBatch, setEditBatch] = useState<ReceivedBatch | null>(null);

  // POLISH-12 (CHANGE 1) — stock rows with no receive_batch_id are receipts
  // taken before batched-receiving shipped (or manually-added stock); they live
  // under Stock Units, not here. `batches` is sorted newest-first, so the last
  // entry's date is the earliest grouped receipt — a good proxy for "the cutoff".
  const hasUngroupedStock = useMemo(
    () => stock.some((s) => !s.receive_batch_id),
    [stock]
  );
  const earliestBatchDate =
    batches.length > 0 ? batches[batches.length - 1].createdAt : null;

  const handleDeleteBatch = (b: (typeof batches)[number]) => {
    if (
      !window.confirm(
        `Delete the entire received batch (${b.totalQty} unit${
          b.totalQty === 1 ? "" : "s"
        })? They are destroyed and the PO's received qty drops accordingly.`
      )
    )
      return;
    startUnitAction(async () => {
      const res = await deleteReceivedBatchRowsAction(product.id, b.stockIds);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Deleted batch — ${res.data.destroyedRows} unit(s)`);
      router.refresh();
    });
  };

  const setUnitStatus = (unitId: string, status: InventoryStockStatus) => {
    startUnitAction(async () => {
      const result = await updateStockUnitAction(unitId, product.id, { status });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Unit marked ${status.replace("_", " ")}`);
      router.refresh();
    });
  };

  // PERM-GRANULAR-1 — removing stock and reversing a receipt record who, when and a
  // MANDATORY reason (shown on this part's history).
  const askReason = (what: string): string | null => {
    const r = window.prompt(`${what}\n\nReason (required — kept on this part's history):`);
    if (r === null) return null;
    if (r.trim().length < 3) {
      toast.error("A reason is required (at least 3 characters).");
      return null;
    }
    return r.trim();
  };

  const removeUnit = (unitId: string) => {
    const reason = askReason("Delete this stock unit? This cannot be undone.");
    if (!reason) return;
    startUnitAction(async () => {
      const result = await deleteStockUnitAction(unitId, product.id, reason);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Stock unit deleted");
      router.refresh();
    });
  };

  // PART-DETAIL B2 (item 15): reverse a whole received PO (by its po_number).
  const removeReceivedPO = (poNumber: string) => {
    const reason = askReason(
      `Reverse the entire received PO ${poNumber}?\n\nThis removes all in-stock units from that receipt and resets the PO's received quantities. If any units are already allocated, consumed, or retired, the action is blocked.`
    );
    if (!reason) return;
    startUnitAction(async () => {
      const result = await deleteReceivedPurchaseOrderAction(
        poNumber,
        product.id,
        reason
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        `Reversed PO ${result.data.poNumber} — removed ${result.data.deletedRows} unit${
          result.data.deletedRows === 1 ? "" : "s"
        }`
      );
      router.refresh();
    });
  };

  const returnUnit = (unitId: string) => {
    startUnitAction(async () => {
      const result = await returnUnitAction(unitId, product.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Returned to stock");
      router.refresh();
    });
  };

  // CUSTODY-1: run a custody transition (serialized units only) + refresh.
  const runCustody = (
    fn: (productId: string, stockId: string) => Promise<{ ok: boolean; error?: string }>,
    unitId: string,
    successMsg: string
  ) => {
    startUnitAction(async () => {
      const result = await fn(product.id, unitId);
      if (!result.ok) {
        toast.error(result.error ?? "Action failed.");
        return;
      }
      toast.success(successMsg);
      router.refresh();
    });
  };

  const handleDelete = () => {
    if (!window.confirm(`Delete "${product.name}"? This cannot be undone.`)) {
      return;
    }
    startDelete(async () => {
      const result = await deleteProductAction(product.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Deleted ${product.name}`);
      router.push("/inventory");
    });
  };

  if (editing) {
    return (
      <div className="space-y-5">
        <Link
          href="/inventory"
          className="text-muted-foreground hover:text-foreground inline-block text-sm"
        >
          ← Back to Inventory
        </Link>
        <PageHeader
          eyebrow={product.sku}
          title={`Edit ${product.name}`}
          description="Update the catalog record. Stock units are managed separately."
        />
        <div className="max-w-4xl">
          <ProductForm
            mode={{ kind: "edit", product }}
            onSubmitSuccess={() => {
              setEditing(false);
              router.refresh();
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Link
        href="/inventory"
        className="text-muted-foreground hover:text-foreground inline-block text-sm"
      >
        ← Back to Inventory
      </Link>
      <PageHeader
        eyebrow={product.sku}
        title={product.name}
        description={product.description ?? undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing(true)}>
              Edit
            </Button>
            {canDelete && (
              <Button
                variant="outline"
                onClick={handleDelete}
                disabled={deleting}
                className="text-red-600 hover:text-red-700"
              >
                {deleting ? "Deleting…" : "Delete"}
              </Button>
            )}
          </>
        }
      />

      {/* IMG-1: product image (when set) */}
      {productImagePublicUrl(product.image_path) ? (
        <Card className="bg-card p-5 shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={productImagePublicUrl(product.image_path)}
            alt={product.name}
            className="max-h-64 rounded-md border border-[var(--border)] object-contain"
          />
        </Card>
      ) : null}

      {/* Catalog fields */}
      <Card className="bg-card p-5 shadow-sm">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* POLISH-12 (CHANGE 2) — single category cell: new tree path as chips,
              else legacy strings, else uncategorized. Replaces the old two cells. */}
          <CategoryDisplay
            path={categoryPath}
            legacyCategory={product.category}
            legacySubcategory={product.subcategory}
          />
          <Detail label="Manufacturer" value={product.manufacturer} />
          <Detail label="Vendor" value={product.vendor} />
          <Detail label="UPC / Barcode" value={product.upc} />
          <Detail label="Master Part #" value={product.master_part_number} />
          <Detail
            label="Replacement Part #"
            value={product.replacement_part_number}
          />
          <Detail
            label="Tracking mode"
            value={
              product.tracking_mode === "bulk"
                ? "Bulk (measured quantity)"
                : product.tracking_mode === "non_serialized"
                  ? "Non-serialized (countable, no serial)"
                  : "Serialized (one row per unit)"
            }
          />
          <Detail label="Unit of measure" value={product.unit_of_measure} />
          <Detail label="On hand" value={formatNumber(onHand)} />
          {showCost && (
            <Detail
              label="Default unit cost"
              value={
                product.default_unit_cost != null
                  ? formatCurrency(Number(product.default_unit_cost))
                  : null
              }
            />
          )}
          <Detail
            label="List price"
            value={
              product.list_price != null
                ? formatCurrency(Number(product.list_price))
                : null
            }
          />
          <Detail
            label="Low-stock at"
            value={product.reorder_point != null ? String(product.reorder_point) : null}
          />
        </dl>
      </Card>

      {/* ATTACH-1 / PART-DETAIL B2 (item 8): product documents, ABOVE stock.
          Four independently-uploadable folders. */}
      <AttachmentsSection
        entityType="product"
        entityId={product.id}
        folders={["Shop Drawings", "Data Sheets", "Manual", "Misc"]}
        allowCustomFolders={false}
        title="Documents"
      />

      {/* Stock units */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-brand-navy flex items-center gap-2 text-sm font-semibold tracking-wide uppercase">
            Stock units{" "}
            <span className="text-muted-foreground font-normal">
              ({stock.length})
            </span>
            {isSerialized && (
              <Badge
                variant="outline"
                className="text-brand-navy border-brand-navy/30 text-[10px] font-medium normal-case"
              >
                Serialized
              </Badge>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {/* REORDER-1: surfaced when at/below the reorder point. */}
            {canReorder &&
              product.reorder_point != null &&
              onHand <= product.reorder_point && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-amber-400 text-amber-700 hover:text-amber-800"
                  onClick={() => setReorderOpen(true)}
                >
                  Reorder
                </Button>
              )}
            {canAddStock && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setAddStockOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Add stock
              </Button>
            )}
            <Button size="sm" onClick={() => setReceiveOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Receive stock
            </Button>
          </div>
        </div>
        <Card className="bg-card overflow-hidden p-0 shadow-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-7" />
                {showCost && (
                  <TableHead className="text-right text-[11px] uppercase">
                    Unit cost
                  </TableHead>
                )}
                <TableHead className="text-right text-[11px] uppercase">
                  Unallocated
                </TableHead>
                <TableHead className="text-right text-[11px] uppercase">
                  Total qty
                </TableHead>
                <TableHead className="text-[11px] uppercase">PO #</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={showCost ? 5 : 4}
                    className="text-muted-foreground py-8 text-center text-sm"
                  >
                    No stock units yet. Use “Receive stock” to add some.
                  </TableCell>
                </TableRow>
              )}
              {costGroups.map((g) => {
                const key = String(g.unitCost);
                const open = expandedCosts[key];
                const summaryCols = showCost ? 5 : 4;
                return (
                  <Fragment key={key}>
                    <TableRow
                      className="cursor-pointer"
                      onClick={() => toggleCost(key)}
                    >
                      <TableCell>
                        {open ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </TableCell>
                      {showCost && (
                        <TableCell className="text-right text-xs font-semibold tabular-nums">
                          {g.unitCost == null ? "—" : formatCurrency(g.unitCost)}
                        </TableCell>
                      )}
                      <TableCell className="text-brand-navy text-right text-sm font-bold tabular-nums">
                        {formatNumber(g.unallocatedQty)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-right text-xs tabular-nums">
                        {formatNumber(g.totalQty)}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs">
                        {g.poNumbers.length > 0 ? g.poNumbers.join(", ") : "—"}
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-muted/30">
                        <TableCell colSpan={summaryCols} className="p-0">
                          <div className="px-4 py-3">
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className="text-[10px] uppercase">Serial</TableHead>
                                  <TableHead className="text-right text-[10px] uppercase">Qty</TableHead>
                                  <TableHead className="text-[10px] uppercase">Current location</TableHead>
                                  <TableHead className="text-[10px] uppercase">PO #</TableHead>
                                  <TableHead className="text-[10px] uppercase">Status</TableHead>
                                  <TableHead className="text-[10px] uppercase">Site</TableHead>
                                  <TableHead className="text-[10px] uppercase">Acquired</TableHead>
                                  <TableHead className="w-10" />
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {g.units.map((s) => {
                                  const isHighlight = s.id === highlightStockId;
                                  return (
                                  <TableRow
                                    key={s.id}
                                    ref={isHighlight ? highlightRowRef : undefined}
                                    data-stock-id={s.id}
                                    className={
                                      isHighlight && highlightActive
                                        ? "bg-brand-gold/10 ring-brand-gold ring-2 ring-inset transition-colors"
                                        : "transition-colors"
                                    }
                                  >
                                    <TableCell className="font-mono text-xs">
                                      {s.serial_number ?? "—"}
                                    </TableCell>
                                    <TableCell className="text-right text-xs tabular-nums">
                                      {s.quantity}
                                    </TableCell>
                                    <TableCell className="text-xs">
                                      {/* MOVE-1: resolved warehouse/truck/job
                                          label, falling back to the legacy
                                          free-text location string. */}
                                      {currentLabels[s.id] ?? s.location ?? "—"}
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-xs">
                                      {s.po_number ?? "—"}
                                    </TableCell>
                                    <TableCell>
                                      {isSerialized ? (
                                        <div className="flex flex-col gap-1">
                                          <span className="text-brand-charcoal text-xs">
                                            {custodyDisplay(s, currentLabels[s.id])}
                                          </span>
                                          {s.custody_status === "delivered" &&
                                            !s.custody_proof_attachment_id && (
                                              <Badge
                                                variant="outline"
                                                className="w-fit border-amber-400 text-[10px] text-amber-700"
                                              >
                                                Missing proof
                                              </Badge>
                                            )}
                                        </div>
                                      ) : (
                                        <Badge
                                          variant="outline"
                                          className="text-[10px] capitalize"
                                        >
                                          {s.status.replace("_", " ")}
                                        </Badge>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-xs">
                                      {s.site_id
                                        ? siteById.get(s.site_id)?.name ??
                                          "Unknown site"
                                        : "—"}
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-xs">
                                      {/* PART-DETAIL B2: show acquired_at, fall
                                          back to created_at when unset. */}
                                      {businessDate(s.acquired_at ?? s.created_at)}
                                    </TableCell>
                                    <TableCell>
                                      <DropdownMenu>
                                        <DropdownMenuTrigger
                                          disabled={unitPending}
                                          aria-label="Unit actions"
                                          className="text-muted-foreground hover:text-brand-charcoal inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-50"
                                        >
                                          <MoreHorizontal className="h-4 w-4" />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                          <DropdownMenuItem
                                            onClick={() => setEditingUnit(s)}
                                          >
                                            Edit
                                          </DropdownMenuItem>
                                          {canMove && (
                                            <DropdownMenuItem
                                              onClick={() => setAdjustTarget(s)}
                                            >
                                              Adjust qty…
                                            </DropdownMenuItem>
                                          )}
                                          <DropdownMenuSeparator />
                                          {isSerialized ? (
                                            // CUSTODY-1: serialized units use the
                                            // chain-of-custody actions, contextual
                                            // to the current custody state.
                                            <>
                                              {canMove &&
                                                s.custody_status !== "consumed" &&
                                                s.custody_status !== "lost" && (
                                                  <DropdownMenuItem
                                                    onClick={() => setMoveTarget(s)}
                                                  >
                                                    Move / Assign…
                                                  </DropdownMenuItem>
                                                )}
                                              {canMove &&
                                                s.custody_status === "in_stock" &&
                                                s.current_cost_center_id && (
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      setDeliverTarget(s.id)
                                                    }
                                                  >
                                                    Mark Delivered…
                                                  </DropdownMenuItem>
                                                )}
                                              {canMove &&
                                                s.custody_status === "delivered" && (
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      runCustody(
                                                        markInstalledAction,
                                                        s.id,
                                                        "Marked installed"
                                                      )
                                                    }
                                                  >
                                                    Mark Installed
                                                  </DropdownMenuItem>
                                                )}
                                              {canMove &&
                                                (s.custody_status === "delivered" ||
                                                  s.custody_status === "installed" ||
                                                  s.current_cost_center_id) && (
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      runCustody(
                                                        markReturnedAction,
                                                        s.id,
                                                        "Returned to Main Warehouse"
                                                      )
                                                    }
                                                  >
                                                    Mark Returned
                                                  </DropdownMenuItem>
                                                )}
                                              {canMove &&
                                                s.custody_status !== "consumed" &&
                                                s.custody_status !== "lost" && (
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      runCustody(
                                                        markConsumedAction,
                                                        s.id,
                                                        "Marked consumed"
                                                      )
                                                    }
                                                  >
                                                    Mark Consumed
                                                  </DropdownMenuItem>
                                                )}
                                              {canMove &&
                                                s.custody_status !== "consumed" &&
                                                s.custody_status !== "lost" && (
                                                  <DropdownMenuItem
                                                    className="text-red-600 focus:text-red-700"
                                                    onClick={() =>
                                                      runCustody(
                                                        markLostAction,
                                                        s.id,
                                                        "Marked lost"
                                                      )
                                                    }
                                                  >
                                                    Mark Lost
                                                  </DropdownMenuItem>
                                                )}
                                            </>
                                          ) : (
                                            <>
                                              {s.status === "in_stock" && (
                                                <>
                                                  {/* MOVE-1: universal Move/Assign. */}
                                                  {canMove && (
                                                    <DropdownMenuItem
                                                      onClick={() => setMoveTarget(s)}
                                                    >
                                                      Move / Assign…
                                                    </DropdownMenuItem>
                                                  )}
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      setUnitStatus(s.id, "consumed")
                                                    }
                                                  >
                                                    Mark consumed
                                                  </DropdownMenuItem>
                                                  <DropdownMenuItem
                                                    onClick={() =>
                                                      setUnitStatus(s.id, "retired")
                                                    }
                                                  >
                                                    Mark retired
                                                  </DropdownMenuItem>
                                                </>
                                              )}
                                              {s.status === "allocated" && (
                                                <DropdownMenuItem
                                                  onClick={() => returnUnit(s.id)}
                                                >
                                                  Return to stock
                                                </DropdownMenuItem>
                                              )}
                                              {(s.status === "consumed" ||
                                                s.status === "retired") && (
                                                <DropdownMenuItem
                                                  onClick={() =>
                                                    setUnitStatus(s.id, "in_stock")
                                                  }
                                                >
                                                  Restore to stock
                                                </DropdownMenuItem>
                                              )}
                                            </>
                                          )}
                                          {canAddStock && (
                                          <>
                                            <DropdownMenuSeparator />
                                          <DropdownMenuItem
                                            className="text-red-600 focus:text-red-700"
                                            onClick={() => removeUnit(s.id)}
                                          >
                                            Delete unit
                                          </DropdownMenuItem>
                                          </>
                                          )}
                                          {canReverseReceipt && s.po_number && (
                                            <DropdownMenuItem
                                              className="text-red-600 focus:text-red-700"
                                              onClick={() =>
                                                removeReceivedPO(s.po_number!)
                                              }
                                            >
                                              Delete entire received PO (
                                              {s.po_number})
                                            </DropdownMenuItem>
                                          )}
                                        </DropdownMenuContent>
                                      </DropdownMenu>
                                    </TableCell>
                                  </TableRow>
                                  );
                                })}
                              </TableBody>
                            </Table>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      </div>

      {/* FIX-BATCH-O: received batches — edit qty / delete whole batch.
          POLISH-12 (CHANGE 1): the panel always renders; when nothing is grouped
          it explains where older receipts live, and when some pre-grouping stock
          coexists with batches a note points back to Stock Units. */}
      <div>
        <h2 className="text-brand-navy mb-2 text-sm font-semibold tracking-wide uppercase">
          Received Batches{" "}
          <span className="text-muted-foreground font-normal normal-case">
            ({batches.length})
          </span>
        </h2>
        <Card className="bg-card overflow-hidden p-0 shadow-sm">
          {batches.length === 0 ? (
            <div className="px-6 py-8 text-center">
              <p className="text-muted-foreground text-sm italic">
                Receipts taken before this update are not grouped here.
              </p>
              <p className="text-muted-foreground mx-auto mt-1 max-w-md text-xs italic">
                Older receipts still appear under Stock Units. New receipts going
                forward will appear in this panel.
              </p>
            </div>
          ) : (
            <>
              {hasUngroupedStock && earliestBatchDate && (
                <p className="text-muted-foreground border-b border-[var(--border)] px-4 py-3 text-xs italic">
                  Receipts from before{" "}
                  {format(parseISO(earliestBatchDate), "MMM d, yyyy")} are not
                  grouped — see Stock Units.
                </p>
              )}
              <Table>
                <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px] uppercase">Received</TableHead>
                  <TableHead className="text-[11px] uppercase">PO #</TableHead>
                  <TableHead className="text-right text-[11px] uppercase">Qty</TableHead>
                  {showCost && (
                    <TableHead className="text-right text-[11px] uppercase">
                      Unit cost
                    </TableHead>
                  )}
                  <TableHead className="text-[11px] uppercase">Status</TableHead>
                  {canMove && <TableHead className="w-40 text-right" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.batchId}>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
                      {businessDate(b.createdAt)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {b.poNumber ?? "Manual"}
                    </TableCell>
                    <TableCell className="text-brand-navy text-right text-xs font-semibold tabular-nums">
                      {formatNumber(b.totalQty)}
                      {isSerialized ? " · serialized" : ""}
                    </TableCell>
                    {showCost && (
                      <TableCell className="text-right text-xs tabular-nums">
                        {b.unitCost == null ? "—" : formatCurrency(b.unitCost)}
                      </TableCell>
                    )}
                    <TableCell className="text-xs">
                      {b.anyInUse ? (
                        <Badge
                          variant="outline"
                          className="border-amber-400 text-[10px] text-amber-700"
                        >
                          Some in use
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">In stock</span>
                      )}
                    </TableCell>
                    {canMove && (
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setEditBatch(b)}
                          >
                            Edit qty
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-600 hover:text-red-700"
                            onClick={() => handleDeleteBatch(b)}
                            disabled={unitPending}
                          >
                            Delete
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                </TableBody>
              </Table>
            </>
          )}
        </Card>
      </div>

      {/* PARTS-2: per-part Purchase Order history (read-only). */}
      <div>
        <h2 className="text-brand-navy mb-2 text-sm font-semibold tracking-wide uppercase">
          Purchase Orders{" "}
          <span className="text-muted-foreground font-normal normal-case">
            ({poHistory.length})
          </span>
        </h2>
        <Card className="bg-card overflow-hidden p-0 shadow-sm">
          {poHistory.length === 0 ? (
            <p className="text-muted-foreground p-5 text-xs">
              This part has never been on a purchase order.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>PO #</TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Order date</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  {showCost && (
                    <TableHead className="text-right">Unit cost</TableHead>
                  )}
                  <TableHead className="text-right">Received</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {poHistory.map((r) => (
                  <TableRow key={`${r.po_id}-${r.po_number}`}>
                    <TableCell className="text-brand-navy font-mono text-xs font-semibold">
                      {r.po_number}
                    </TableCell>
                    <TableCell className="text-xs">{r.vendor_name}</TableCell>
                    <TableCell className="text-muted-foreground text-xs capitalize">
                      {r.status.replace(/_/g, " ")}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {r.order_date
                        ? format(parseISO(r.order_date), "MMM d, yyyy")
                        : businessDate(r.created_at)}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {formatNumber(r.quantity)}
                    </TableCell>
                    {showCost && (
                      <TableCell className="text-right text-xs tabular-nums">
                        {r.unit_cost != null ? formatCurrency(r.unit_cost) : "—"}
                      </TableCell>
                    )}
                    <TableCell className="text-right text-xs tabular-nums">
                      {formatNumber(r.received_qty)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>

      {/* MOVE-1 / FIX-BATCH-O: full-range, paginated, Toronto-time history. */}
      <MovementHistory
        movements={movements}
        productId={product.id}
        partLabel={product.master_part_number ?? product.sku}
      />

      {/* PERM-GRANULAR-1: manual adds, removals and receipt reversals — who, when, why. */}
      <StockAdjustmentsPanel adjustments={adjustments} />

      {/* INV-9-3: pickup slips that issued this product. */}
      <PickupSlipsPanel productId={product.id} />

      {/* MATERIALS-1: invoices that bill this part. */}
      <div>
        <h2 className="text-brand-navy mb-2 text-sm font-semibold tracking-wide uppercase">
          Invoices{" "}
          <span className="text-muted-foreground font-normal normal-case">
            ({invoices.length})
          </span>
        </h2>
        <Card className="bg-card overflow-hidden p-0 shadow-sm">
          {invoices.length === 0 ? (
            <p className="text-muted-foreground p-5 text-xs">
              This part isn&rsquo;t on any invoice yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice #</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>Project</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="text-brand-navy font-mono text-xs font-semibold">
                      <Link
                        href={`/invoices/${inv.id}`}
                        className="hover:underline"
                      >
                        {inv.invoice_number ?? "Draft"}
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs">
                      {inv.client_name ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground font-mono text-xs">
                      {inv.project_number ?? "—"}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide capitalize ${STATUS_TONE[inv.status] ?? STATUS_TONE.draft}`}
                      >
                        {inv.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-brand-charcoal text-right text-xs font-semibold tabular-nums">
                      {formatCurrency(Number(inv.total))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>

      {/* AUD-2 — full audit trail for this product (own rows + rolled-up children). */}
      <ActivitySection entityType="inventory" entityId={product.id} />

      <ReceiveStockForm
        productId={product.id}
        trackingMode={product.tracking_mode}
        packSize={product.pack_size}
        trackIndividual={product.track_individual_units}
        unitOfMeasure={product.unit_of_measure}
        open={receiveOpen}
        onOpenChange={setReceiveOpen}
        onReceived={() => {
          setReceiveOpen(false);
          router.refresh();
        }}
      />

      <AddStockForm
        productId={product.id}
        isSerialized={isSerialized}
        packSize={product.pack_size}
        trackIndividual={product.track_individual_units}
        unitOfMeasure={product.unit_of_measure}
        open={addStockOpen}
        onOpenChange={setAddStockOpen}
        onAdded={() => {
          setAddStockOpen(false);
          router.refresh();
        }}
      />

      <MoveAssignDialog
        productId={product.id}
        unit={moveTarget}
        locations={locations}
        open={moveTarget !== null}
        onOpenChange={(o) => {
          if (!o) setMoveTarget(null);
        }}
        onMoved={() => {
          setMoveTarget(null);
          router.refresh();
        }}
      />

      <MarkDeliveredDialog
        productId={product.id}
        stockId={deliverTarget}
        open={deliverTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDeliverTarget(null);
        }}
        onDone={() => {
          setDeliverTarget(null);
          router.refresh();
        }}
      />

      <AdjustStockDialog
        productId={product.id}
        unit={adjustTarget}
        serialized={isSerialized}
        open={adjustTarget !== null}
        onOpenChange={(o) => {
          if (!o) setAdjustTarget(null);
        }}
        onDone={() => {
          setAdjustTarget(null);
          router.refresh();
        }}
      />

      <EditReceivedBatchDialog
        productId={product.id}
        batch={editBatch}
        open={editBatch !== null}
        onOpenChange={(o) => {
          if (!o) setEditBatch(null);
        }}
        onDone={() => {
          setEditBatch(null);
          router.refresh();
        }}
      />

      <ReorderDialog
        part={
          {
            id: product.id,
            sku: product.sku,
            name: product.name,
            masterPartNumber: product.master_part_number,
            onHand,
            reorderPoint: product.reorder_point ?? 0,
            suggestedQty:
              product.reorder_qty ??
              Math.max((product.reorder_point ?? 0) - onHand, 0),
            defaultCost: Number(product.default_unit_cost ?? 0),
          } satisfies ReorderPart
        }
        open={reorderOpen}
        onOpenChange={setReorderOpen}
      />

      {editingUnit && (
        <EditStockUnitForm
          key={editingUnit.id}
          productId={product.id}
          trackingMode={product.tracking_mode}
          unit={editingUnit}
          open
          onOpenChange={(o) => {
            if (!o) setEditingUnit(null);
          }}
          onSaved={() => {
            setEditingUnit(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

// CUSTODY-1: combined custody/location status label for a serialized unit.
function custodyDisplay(
  s: RedactedStockRow,
  currentLabel: string | undefined
): string {
  switch (s.custody_status) {
    case "lost":
      return `Lost — last seen ${s.last_known_label ?? currentLabel ?? "unknown"}`;
    case "consumed":
      return "Consumed";
    case "installed":
      return "Installed";
    case "delivered":
      return currentLabel ? `Delivered (${currentLabel})` : "Delivered";
    case "returned":
      return "Returned";
    default: // in_stock
      return currentLabel ? `In ${currentLabel}` : "In stock";
  }
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-muted-foreground text-[10px] font-semibold tracking-wider uppercase">
        {label}
      </dt>
      <dd className="text-brand-charcoal mt-0.5 text-sm">{value || "—"}</dd>
    </div>
  );
}

// POLISH-12 (CHANGE 2) — the category cell. Prefers the new hierarchical tree
// path (navy chips, gold "/" separators); falls back to the legacy free-text
// strings ("Legacy: …"), then "Uncategorized". The editing surface is the
// ProductForm's cascading category Selects — this view is read-only.
function CategoryDisplay({
  path,
  legacyCategory,
  legacySubcategory,
}: {
  path: string[];
  legacyCategory: string | null;
  legacySubcategory: string | null;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-[10px] font-semibold tracking-wider uppercase">
        Category
      </dt>
      <dd className="mt-1">
        {path.length > 0 ? (
          <span className="flex flex-wrap items-center gap-1">
            {path.map((seg, i) => (
              <Fragment key={i}>
                {i > 0 ? (
                  <span className="text-brand-gold text-xs" aria-hidden>
                    /
                  </span>
                ) : null}
                <span className="text-brand-navy border-brand-gold/40 bg-brand-navy/5 rounded border px-1.5 py-0.5 text-xs font-medium">
                  {seg}
                </span>
              </Fragment>
            ))}
          </span>
        ) : legacyCategory ? (
          <span className="text-muted-foreground text-sm italic">
            Legacy: {legacyCategory}
            {legacySubcategory ? ` / ${legacySubcategory}` : ""}
          </span>
        ) : (
          <span className="text-muted-foreground text-sm italic">
            Uncategorized
          </span>
        )}
      </dd>
    </div>
  );
}

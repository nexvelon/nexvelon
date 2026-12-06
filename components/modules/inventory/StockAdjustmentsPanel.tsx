// PERM-GRANULAR-1 Step 3 addendum — the part's stock-adjustment history: every manual
// add, manual removal and receipt reversal, with WHO, WHEN and the REASON they gave.
// These are the actions that can make stock disappear; this list is what makes them
// visible later. Read-only (stock_adjustments is append-only, migration 0159).

import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StockAdjustment } from "@/lib/api/stock-adjustments";

const KIND_LABEL: Record<StockAdjustment["kind"], string> = {
  manual_add: "Added manually",
  manual_remove: "Removed manually",
  receipt_reversal: "Receipt reversed",
};

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function StockAdjustmentsPanel({ adjustments }: { adjustments: StockAdjustment[] }) {
  return (
    <div>
      <h2 className="text-brand-navy mb-2 text-sm font-semibold tracking-wide uppercase">
        Stock adjustments{" "}
        <span className="text-muted-foreground font-normal normal-case">({adjustments.length})</span>
      </h2>
      <Card className="bg-card overflow-hidden p-0 shadow-sm">
        {adjustments.length === 0 ? (
          <p className="text-muted-foreground p-4 text-sm">
            No manual adds, removals or receipt reversals for this part.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">When</TableHead>
                <TableHead className="text-xs">Who</TableHead>
                <TableHead className="text-xs">What</TableHead>
                <TableHead className="text-right text-xs">Qty</TableHead>
                <TableHead className="text-xs">Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adjustments.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="text-xs whitespace-nowrap tabular-nums">{when(a.created_at)}</TableCell>
                  <TableCell className="text-xs">{a.actor_name ?? "—"}</TableCell>
                  <TableCell className="text-xs">
                    {KIND_LABEL[a.kind]}
                    {a.po_number ? ` · PO ${a.po_number}` : ""}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {a.quantity > 0 ? `+${a.quantity}` : a.quantity}
                  </TableCell>
                  <TableCell className="text-xs">{a.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

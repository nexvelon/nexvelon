"use client";

// PERM-DB-2 addendum (Jay) — every audit-history deletion Admin chose to RECORD: who, when,
// which history, how many rows, the reason, and a snapshot of exactly what was erased.
// ("No trace" deletions, by design, appear nowhere.) Admin only; read-only.

import { Fragment, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listAuditDeletionsAction } from "@/app/(app)/settings/settings-audit-actions";
import type { AuditDeletion } from "@/lib/api/audit-deletions";

const TABLE_LABEL: Record<AuditDeletion["audit_table"], string> = {
  quote_audit_log: "Quote history",
  settings_audit_log: "Settings history",
  stock_movements: "Stock movements",
};

export function AuditDeletionsPane() {
  const [rows, setRows] = useState<AuditDeletion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    listAuditDeletionsAction().then((r) => (r.ok ? setRows(r.data) : setError(r.error)));
  }, []);

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-brand-navy font-serif text-lg">Deleted audit records</h2>
        <p className="text-muted-foreground text-sm">
          Audit history an Admin deleted and chose to record — who, when, why, and exactly what was erased.
          Deletions made &ldquo;with no trace&rdquo; are not listed.
        </p>
      </div>
      <Card className="bg-card overflow-hidden p-0 shadow-sm">
        {error ? (
          <p className="text-muted-foreground p-4 text-sm">{error}</p>
        ) : rows === null ? (
          <p className="text-muted-foreground p-4 text-sm">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground p-4 text-sm">No recorded deletions.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">When</TableHead>
                <TableHead className="text-xs">Who</TableHead>
                <TableHead className="text-xs">History</TableHead>
                <TableHead className="text-xs">What</TableHead>
                <TableHead className="text-right text-xs">Rows</TableHead>
                <TableHead className="text-xs">Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <Fragment key={d.id}>
                  <TableRow className="cursor-pointer" onClick={() => setOpen(open === d.id ? null : d.id)}>
                    <TableCell className="text-xs whitespace-nowrap">
                      {new Date(d.created_at).toLocaleString("en-CA", { timeZone: "America/Toronto" })}
                    </TableCell>
                    <TableCell className="text-xs">{d.actor_name ?? "—"}</TableCell>
                    <TableCell className="text-xs">{TABLE_LABEL[d.audit_table]}</TableCell>
                    <TableCell className="text-xs">{d.scope}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{d.row_count}</TableCell>
                    <TableCell className="text-xs">{d.reason}</TableCell>
                  </TableRow>
                  {open === d.id && (
                    <TableRow>
                      <TableCell colSpan={6} className="bg-muted/30">
                        <pre className="max-h-80 overflow-auto text-[11px] whitespace-pre-wrap">
                          {JSON.stringify(d.rows, null, 2)}
                        </pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

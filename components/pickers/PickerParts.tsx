"use client";

// The building blocks of every "choose people" picker in the app, lifted from
// the QUOTE-PORTAL-2 recipient picker so the quote recipients and site access
// (SCOPE-1B) look and behave the same: a search box, removable chips, and option
// rows of a name over a muted detail line.

import type { ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";

export function PickerSearch({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  /** Accessible name; defaults to the placeholder. */
  label?: string;
}) {
  return (
    <div className="relative">
      <Search className="text-muted-foreground absolute left-2 top-2.5 h-4 w-4" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        className="pl-8"
      />
    </div>
  );
}

export function PickerChip({
  children,
  onRemove,
  removeLabel,
  title,
}: {
  children: ReactNode;
  onRemove: () => void;
  removeLabel: string;
  title?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-[var(--muted)] px-2 py-0.5 text-xs" title={title}>
      {children}
      <button type="button" onClick={onRemove} aria-label={removeLabel}>
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

export function PickerOptionRow({
  title,
  detail,
  actions,
}: {
  title: ReactNode;
  detail: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 text-sm last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{title}</div>
        <div className="text-muted-foreground truncate text-xs">{detail}</div>
      </div>
      {actions}
    </div>
  );
}

/** The bordered, scrolling list the option rows sit in. */
export function PickerList({ children }: { children: ReactNode }) {
  return <div className="mt-2 max-h-56 overflow-auto rounded border border-[var(--border)]">{children}</div>;
}

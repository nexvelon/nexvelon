"use client";

// The People / Roles option list shared by "Who can see this site" (SCOPE-1B) and
// "Who can see this client" (SCOPE-4), so the two controls look and behave alike.

import { Button } from "@/components/ui/button";
import { PickerOptionRow } from "@/components/pickers/PickerParts";
import { entryKey, type Entry, type PickerOption } from "@/lib/scope/site-access-picker";

export function AccessOptionGroup({
  title,
  options,
  onToggle,
  pending,
  empty,
}: {
  title: string;
  options: PickerOption[];
  onToggle: (e: Entry) => void;
  pending: boolean;
  empty: string;
}) {
  return (
    <div role="group" aria-label={title}>
      <p className="text-muted-foreground bg-[var(--muted)] px-3 py-1 text-[10px] font-medium uppercase tracking-wide">
        {title}
      </p>
      {options.length === 0 ? (
        <p className="text-muted-foreground px-3 py-2 text-xs">{empty}</p>
      ) : (
        options.map((o) => (
          <PickerOptionRow
            key={entryKey(o.entry)}
            title={o.label}
            detail={
              <>
                {o.detail}
                {o.coveredBy && !o.granted && ` · already covered by the ${o.coveredBy} role`}
              </>
            }
            actions={
              o.granted ? (
                <span className="text-muted-foreground text-[11px]">Already granted</span>
              ) : (
                <Button
                  size="sm"
                  variant={o.selected ? "default" : "outline"}
                  aria-pressed={o.selected}
                  aria-label={`${o.selected ? "Unselect" : "Select"} ${o.label}`}
                  disabled={pending}
                  onClick={() => onToggle(o.entry)}
                >
                  {o.selected ? "Selected" : "Select"}
                </Button>
              )
            }
          />
        ))
      )}
    </div>
  );
}

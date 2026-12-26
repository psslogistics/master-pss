"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatStatusLabel } from "@/lib/display";

export function StatusBadge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "positive" | "warning" | "critical" | "navy" }) {
  const tones = { neutral: "border-border bg-muted text-muted-foreground", positive: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", warning: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300", critical: "border-destructive/25 bg-destructive/10 text-destructive", navy: "border-primary/25 bg-primary/10 text-primary" };
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold", tones[tone])}>{typeof children === "string" ? formatStatusLabel(children) : children}</span>;
}

export function EmptyState({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return <div className="grid min-h-56 place-items-center rounded-xl border border-dashed border-border bg-muted/30 p-8 text-center"><div><p className="font-semibold text-foreground">{title}</p><p className="mt-1 text-sm text-muted-foreground">{description}</p>{children}</div></div>;
}

export function Modal({ open, onClose, title, description, children, size = "md" }: { open: boolean; onClose(): void; title: string; description?: string; children: React.ReactNode; size?: "md" | "lg" }) {
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const panel = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTargets = () => Array.from(panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    )).filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
    panel.focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation(); closeRef.current(); return;
      }
      if (event.key !== "Tab") return;
      const targets = focusTargets();
      const first = targets[0], last = targets[targets.length - 1];
      const focus = document.activeElement;
      if (!first || !last) { event.preventDefault(); panel.focus(); return; }
      if (event.shiftKey && (focus === first || focus === panel || !panel.contains(focus))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (focus === last || focus === panel || !panel.contains(focus))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  return <div className="fixed inset-0 z-50 grid place-items-center bg-background/60 p-4 backdrop-blur-sm" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cn("max-h-[90dvh] min-w-0 w-full overflow-auto rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl animate-in fade-in zoom-in-95 duration-150", size === "lg" ? "max-w-3xl" : "max-w-lg")}>
      <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-border/60 bg-popover/95 px-3 py-3 backdrop-blur-xl sm:px-5 sm:py-4">
        <div><h2 className="text-base font-semibold tracking-tight text-foreground">{title}</h2>{description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}</div>
        <button onClick={onClose} aria-label="Close dialog" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"><X className="size-4" /></button>
      </div>
      <div className="min-w-0 p-3 sm:p-6">{children}</div>
    </div>
  </div>;
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-sm font-semibold text-foreground">{label}</span>{children}{hint && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}</label>;
}

export const inputClass = "min-h-10 min-w-0 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground shadow-xs outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/10";

export function SegmentedPicker({ value, options, onChange, label }: { value: string; options: { value: string; label: string }[]; onChange(value: string): void; label: string }) {
  return <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">{options.map((option) => <button type="button" role="radio" aria-checked={value === option.value} key={option.value} onClick={() => onChange(option.value)} className={cn("rounded-lg border px-3 py-2.5 text-left text-xs transition", value === option.value ? "border-primary bg-primary/5 font-semibold text-primary ring-4 ring-primary/10" : "border-border text-muted-foreground hover:border-primary/50 hover:bg-accent")}>{option.label}</button>)}</div>;
}

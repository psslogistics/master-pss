"use client";

import { Check, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type ConfirmationToastTone = "success" | "error" | "info" | "warning";

export default function ConfirmationToast({ message, tone = "success", onClose, duration, queuedCount = 0 }: { message: string; tone?: ConfirmationToastTone; onClose: () => void; duration?: number; queuedCount?: number }) {
  const closeRef = useRef(onClose);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const timeout = tone === "error" ? 0 : duration ?? (tone === "warning" ? 7000 : 3200);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!timeout || hovered || focused) return;
    const timer = window.setTimeout(() => closeRef.current(), timeout);
    return () => window.clearTimeout(timer);
  }, [message, tone, timeout, hovered, focused]);

  const styles = {
    success: { icon: Check, className: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    error: { icon: TriangleAlert, className: "border-destructive/25 bg-destructive/10 text-destructive" },
    info: { icon: Info, className: "border-primary/25 bg-primary/10 text-primary" },
    warning: { icon: TriangleAlert, className: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  }[tone];
  const Icon = styles.icon;

  return <div role={tone === "error" ? "alert" : "status"} aria-atomic="true" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)} onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }} className={`fixed bottom-4 right-4 z-70 flex max-w-[calc(100vw-2rem)] sm:max-w-sm items-center gap-2 rounded-xl border px-3.5 py-3 text-xs font-medium shadow-xl backdrop-blur-xl ${styles.className}`}><Icon aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{message}{queuedCount > 0 && <span className="block text-[10px] opacity-75">{queuedCount} more notification{queuedCount === 1 ? "" : "s"}</span>}</span><button type="button" aria-label="Dismiss notification" onClick={onClose} className="ml-2 rounded-md p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"><X className="h-3.5 w-3.5" /></button></div>;
}


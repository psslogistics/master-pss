"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ConfirmationToastTone } from "@/components/ui/confirmationToast";

type Toast = { id: number; message: string; tone: ConfirmationToastTone };
const MAX_QUEUE = 8;
export function useAdminToasts() {
  const [queue, setQueue] = useState<Toast[]>([]);
  const nextId = useRef(0);
  useEffect(() => {
    const notify = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!detail || typeof detail !== "object" || !("message" in detail) || typeof detail.message !== "string" || !detail.message.trim()) return;
      const tone = !("tone" in detail) ? "success" : (detail.tone === "error" || detail.tone === "warning" || detail.tone === "info" || detail.tone === "success") ? detail.tone : "info";
      const toast: Toast = { id: ++nextId.current, message: detail.message.trim(), tone };
      setQueue(current => {
        if (current.some(item => item.message === toast.message && item.tone === toast.tone)) return current;
        const next = [...current, toast];
        // Keep critical notifications ahead of routine ones, in arrival order.
        // Bound memory without dropping the newest error behind routine noise.
        const errors = next.filter(item => item.tone === "error").slice(-MAX_QUEUE);
        return [...errors, ...next.filter(item => item.tone !== "error").slice(0, MAX_QUEUE - errors.length)];
      });
    };
    window.addEventListener("pss-admin-toast", notify);
    return () => window.removeEventListener("pss-admin-toast", notify);
  }, []);
  const dismissToast = useCallback((id: number) => setQueue(current => current.filter(item => item.id !== id)), []);
  return { toast: queue[0] ?? null, queuedCount: Math.max(0, queue.length - 1), dismissToast };
}

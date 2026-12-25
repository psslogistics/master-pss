"use client";
import { useEffect, useState } from "react";
import { safeErrorDigest } from "@/lib/safe-error-reference";

export function useErrorReference(error: unknown, scope: "route" | "workspace" | "global") {
  const digest = safeErrorDigest(error);
  const [local, setLocal] = useState<{ error: unknown; reference: string } | null>(null);
  useEffect(() => {
    let active = true;
    const reference = digest ?? (typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : "client-unavailable");
    console.error("PSS Master UI error", { scope, reference });
    queueMicrotask(() => { if (active) setLocal({ error, reference }); });
    return () => { active = false; };
  }, [error, scope, digest]);
  return digest ?? (local?.error === error ? local?.reference : undefined);
}

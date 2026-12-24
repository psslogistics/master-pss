"use client";
import { useState } from "react";
import { workspaceHost, workspaceLink, workspaceLinksEnabled } from "@/lib/employee-workspace";

export function EmployeeWorkspaceLink({ slug, active, privileged = false, copy = false }: { slug: unknown; active: boolean; privileged?: boolean; copy?: boolean }) {
  const [notice, setNotice] = useState("");
  const host = workspaceHost(slug);
  const url = workspaceLink(slug);
  if (!host || !url) return <span>Not assigned</span>;
  if (!active || privileged) return <span>{host} <small>(inactive)</small></span>;
  const enabled = workspaceLinksEnabled(slug);
  async function copyLink() {
    try { await navigator.clipboard.writeText(url!); setNotice("Copied"); }
    catch { setNotice("Copy unavailable; select the link manually."); }
  }
  return <span className="inline-flex flex-wrap items-center gap-2 break-all">
    {enabled ? <a href={url} target="_blank" rel="noopener noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-primary">{host}</a> : <span>{host} <small className="text-muted-foreground">(domain activation pending)</small></span>}
    {copy && enabled && <button type="button" onClick={() => void copyLink()} className="rounded border border-border px-2 py-1 text-xs font-semibold hover:bg-muted" aria-label="Copy employee workspace link">Copy link</button>}
    {notice && <span role="status" className="text-xs">{notice}</span>}
  </span>;
}

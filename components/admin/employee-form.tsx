"use client";

import { FormEvent, useId, useMemo, useRef, useState } from "react";
import type { Employee, EmployeeDraft, Role } from "@/lib/admin-domain";
import { makeWorkspaceSlug } from "@/lib/admin-domain";
import { normalizeWorkspaceSlug, workspaceHost } from "@/lib/employee-workspace";
import { Field, inputClass } from "@/components/admin/ui";

export function EmployeeForm({ roles, employee, onSubmit, onCancel, onSubmittingChange }: { roles: Role[]; employee?: Employee; onSubmit(draft: EmployeeDraft): string | undefined | Promise<string | undefined>; onCancel(): void; onSubmittingChange?(submitting: boolean): void }) {
  const [draft, setDraft] = useState<EmployeeDraft>(() => ({ name: employee?.name ?? "", email: employee?.email ?? "", phone: employee?.phone ?? "", employeeId: employee?.employeeCode ?? "", department: employee?.department ?? "Operations", roleId: employee?.roleId ?? roles.find((role) => role.id !== "role-super")?.id ?? "", workspaceSlug: employee?.workspaceSlug ?? "", temporaryPassword: "" }));
  const [slugEdited, setSlugEdited] = useState(Boolean(employee));
  const [error, setError] = useState("");
  const [errorField, setErrorField] = useState<keyof EmployeeDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const locked = useRef(false);
  const alertId = useId();
  const roleOptions = useMemo(() => roles.filter((role) => role.department !== "System" && role.id !== "role-super").map((role) => ({ value: role.id, label: role.name })), [roles]);
  const selectedRoleId = draft.roleId || (!employee ? roleOptions[0]?.value ?? "" : "");
  function update<K extends keyof EmployeeDraft>(key: K, value: EmployeeDraft[K]) {
    if (locked.current) return;
    if (errorField === key || (key === "name" && errorField === "workspaceSlug" && !slugEdited)) { setErrorField(null); setError(""); }
    setDraft((current) => ({ ...current, [key]: value, ...(key === "name" && !slugEdited ? { workspaceSlug: makeWorkspaceSlug(String(value)) } : {}) }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    setError(""); setErrorField(null);
    const invalid = (field: keyof EmployeeDraft, message: string) => {
      setErrorField(field); setError(message);
      const control = event.currentTarget.elements.namedItem(field);
      if (control instanceof HTMLElement) queueMicrotask(() => control.focus());
    };
    if (draft.name.trim().length < 3) return invalid("name", "Enter the employee's full name (at least 3 characters).");
    if (!/^\S+@\S+\.\S+$/.test(draft.email)) return invalid("email", "Enter a valid work email.");
    if ((!employee || draft.workspaceSlug !== employee.workspaceSlug) && (normalizeWorkspaceSlug(draft.workspaceSlug) !== draft.workspaceSlug || !draft.workspaceSlug)) return invalid("workspaceSlug", "Use 1–63 lowercase letters, numbers or hyphens, without leading/trailing hyphens or a reserved hostname.");
    if (!selectedRoleId || !roleOptions.some((role) => role.value === selectedRoleId)) return invalid("roleId", "Select a valid employee role.");
    if (!employee && draft.temporaryPassword.length < 8) return invalid("temporaryPassword", "Temporary password must be at least 8 characters.");
    locked.current = true; setSubmitting(true); onSubmittingChange?.(true);
    try {
      const message = await onSubmit({ ...draft, roleId: selectedRoleId });
      if (message) setError(message);
    } catch {
      setError("Unable to reach the employee service. Check your connection and confirm the account before retrying.");
    } finally {
      locked.current = false; setSubmitting(false); onSubmittingChange?.(false);
    }
  }
  const fieldProps = (name: keyof EmployeeDraft) => ({ name, "aria-invalid": errorField === name ? true : undefined, "aria-describedby": errorField === name ? alertId : undefined });
  return <form noValidate onSubmit={submit} className="space-y-5" aria-describedby={error ? alertId : undefined}>
    {error && <p id={alertId} role="alert" className="rounded-xl bg-destructive/10 px-3 py-2.5 text-xs font-medium text-destructive">{error}</p>}
    <fieldset disabled={submitting} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name"><input required {...fieldProps("name")} className={inputClass} value={draft.name} onChange={event => update("name", event.target.value)} placeholder="Rahul Sharma" /></Field>
        <Field label="Work email (User ID)"><input required {...fieldProps("email")} className={inputClass} value={draft.email} onChange={event => update("email", event.target.value)} type="email" placeholder="rahul@psslogistics.in" /></Field>
        <Field label="Employee ID" hint="Optional. Leave blank to generate the next EMP-#### ID."><input name="employeeId" className={inputClass} value={draft.employeeId ?? ""} onChange={event => update("employeeId", event.target.value)} placeholder="EMP-0028" /></Field>
        <Field label="Phone"><input name="phone" className={inputClass} value={draft.phone} onChange={event => update("phone", event.target.value)} placeholder="+91 98765 00000" /></Field>
        <Field label="Department"><input name="department" className={inputClass} value={draft.department} onChange={event => update("department", event.target.value)} placeholder="Operations" /></Field>
      </div>
      <Field label="Workspace slug" hint={workspaceHost(draft.workspaceSlug) ? `Workspace preview: ${workspaceHost(draft.workspaceSlug)}` : "Enter an available employee workspace slug."}><input required {...fieldProps("workspaceSlug")} className={inputClass} value={draft.workspaceSlug} onChange={event => { setSlugEdited(true); update("workspaceSlug", event.target.value.toLowerCase().replace(/\s+/g, "-")); }} /></Field>
      <Field label="Role"><select required {...fieldProps("roleId")} aria-label="Select employee role" className={inputClass} value={selectedRoleId} onChange={event => update("roleId", event.target.value)}><option value="">Select employee role</option>{roleOptions.map(role => <option key={role.value} value={role.value}>{role.label}</option>)}</select></Field>
      {!employee && <Field label="Temporary password" hint="The employee must change this password after first sign-in."><input required minLength={8} {...fieldProps("temporaryPassword")} className={inputClass} value={draft.temporaryPassword} onChange={event => update("temporaryPassword", event.target.value)} type="password" autoComplete="new-password" placeholder="At least 8 characters" /></Field>}
    </fieldset>
    {submitting && <p role="status" className="text-xs text-muted-foreground">{employee ? "Saving employee changes…" : "Creating employee in Supabase…"}</p>}
    <div className="flex justify-end gap-2 border-t border-border/60 pt-5"><button type="button" disabled={submitting} onClick={onCancel} className="h-9 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium shadow-xs transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">Cancel</button><button type="submit" disabled={submitting} aria-busy={submitting} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70">{submitting ? employee ? "Saving…" : "Creating…" : employee ? "Save changes" : "Create employee"}</button></div>
  </form>;
}

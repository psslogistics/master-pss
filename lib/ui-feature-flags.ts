// Build-time UI-only kill switch; never use these flags as authorization.
export function masterFilterUndoEnabled() {
  return process.env.NEXT_PUBLIC_MASTER_FILTER_UNDO_ENABLED !== "false";
}

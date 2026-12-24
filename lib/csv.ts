/** Spreadsheet-safe, RFC-style quoted field. Protect formula-looking user data
 * even after leading whitespace/control characters; preserve commas and quotes. */
export function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const text = /^[\s\u0000-\u001f]*[=+@-]/.test(raw) || /^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csvRows(rows: readonly (readonly unknown[])[]): string {
  return rows.map(row => row.map(csvCell).join(",")).join("\r\n");
}

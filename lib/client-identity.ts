/** Display identity only; every option value is the original client ID. */
export type ClientIdentity = { id: string; name?: string | null; code?: string | null; legal_name?: string | null; client_code?: string | null };
const clean = (value?: string | null) => (value ?? "").trim();
const canonical = (value: string) => value.toLocaleLowerCase("en-IN").replace(/\s+/g, " ");
export function clientOptions(clients: readonly ClientIdentity[]) {
  const rows = clients.map(client => ({
    id: client.id,
    name: clean(client.name) || clean(client.legal_name) || "Unnamed client",
    code: clean(client.code) || clean(client.client_code),
  }));
  const codeCount = new Map<string, number>();
  const prefixCount = new Map<string, number>();
  const labelCount = new Map<string, number>();
  const base = (row: typeof rows[number]) => row.name + (row.code ? " · " + row.code : "");
  for (const row of rows) {
    for (const [map, key] of [[codeCount, canonical(row.code)], [prefixCount, row.id.slice(0, 8)], [labelCount, canonical(base(row))]] as const) {
      map.set(key, (map.get(key) ?? 0) + 1);
    }
  }
  return rows.map(row => ({
    value: row.id,
    label: base(row) + (!row.code || (codeCount.get(canonical(row.code)) ?? 0) > 1 || (labelCount.get(canonical(base(row))) ?? 0) > 1
      ? " · ID " + ((prefixCount.get(row.id.slice(0, 8)) ?? 0) > 1 ? row.id : row.id.slice(0, 8))
      : ""),
  }));
}
export function clientLabelById(id: string, clients: readonly ClientIdentity[]) {
  return clientOptions(clients).find(option => option.value === id)?.label ?? (id ? "Unknown client · ID " + id : "Unknown client");
}

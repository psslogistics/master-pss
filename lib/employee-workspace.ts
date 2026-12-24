export const WORKSPACE_SUFFIX = "admin.psslogistics.in";
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const reserved = new Set(["www", "api", "employee", "client", "admin", "master", "auth", "mail", "smtp", "support", "status", "static", "assets", "cdn", "dashboard", "login", "sign-in", "vercel", "localhost"]);

export function normalizeWorkspaceSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase();
  return slugPattern.test(slug) && !reserved.has(slug) && !slug.startsWith("xn--") ? slug : null;
}

export function workspaceHost(value: unknown): string | null {
  const slug = normalizeWorkspaceSlug(value);
  return slug && slug === value ? `${slug}.${WORKSPACE_SUFFIX}` : null;
}

export function workspaceLink(value: unknown): string | null {
  const host = workspaceHost(value);
  return host ? `https://${host}/sign-in` : null;
}

/** Deploy code safely before DNS/TLS; don't promise reachability or share links
 * until the approved workspace-domain release is independently verified. */
export function workspaceLinksEnabled(slug: unknown): boolean {
  if (!workspaceHost(slug) || process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED !== "true") return false;
  const published = (process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS || "").split(",").map(value => value.trim());
  // The wildcard value is reserved for a verified wildcard DNS/TLS cutover.
  return published.includes("*") || published.includes(slug as string);
}

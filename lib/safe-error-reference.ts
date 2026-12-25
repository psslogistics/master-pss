// Next error digests are framework-generated numeric identifiers. Avoid logging
// arbitrary error fields, messages, routes, URL parameters or customer payloads.
export function safeErrorDigest(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("digest" in error)) return null;
  return typeof error.digest === "string" && /^\d{1,20}$/.test(error.digest) ? error.digest : null;
}
export function serverErrorEvent(error: unknown, method: unknown, routeType: unknown) {
  return {
    event: "master_request_error",
    digest: safeErrorDigest(error),
    method: typeof method === "string" && ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(method) ? method : "OTHER",
    routeType: typeof routeType === "string" && ["render", "route", "action", "proxy"].includes(routeType) ? routeType : "unknown",
  };
}

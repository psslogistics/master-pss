import type { Instrumentation } from "next";
import { serverErrorEvent } from "@/lib/safe-error-reference";

// Existing Vercel platform logs receive this bounded structured event. No new
// external telemetry, request headers, paths, stack traces or payload transfer.
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  console.error("PSS Master request error", serverErrorEvent(error, request.method, context.routeType));
};

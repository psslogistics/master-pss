import type { CookieOptions } from "@supabase/ssr";

// Preserve the SDK's host-only cookie name, encoding, and JS-readable refresh
// mechanism. Production always uses HTTPS; local development can use HTTP.
export const authCookieOptions: CookieOptions = {
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
};

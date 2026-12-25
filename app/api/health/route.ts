import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
// Liveness only: never exposes credentials, build IDs, account state or database
// details, and never invokes a provider. Worker/dependency health is separate.
export function GET() {
  return NextResponse.json({ ok: true, service: "master-panel" }, { headers: { "Cache-Control": "no-store" } });
}

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { RECOVERY_COOKIE, signPasswordContext, validPasswordContext, verifiedPasswordActor } from "@/lib/auth/password-recovery";

const noStore = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const actor = await verifiedPasswordActor(supabase);
    if (!actor) return NextResponse.json({ allowed: false }, { status: 401, headers: noStore });
    const required = new URL(request.url).searchParams.get("required") === "1";
    if (required ? !actor.mustChangePassword : !validPasswordContext((await cookies()).get(RECOVERY_COOKIE)?.value,actor,"recovery")) {
      return NextResponse.json({ allowed: false }, { status: 403, headers: noStore });
    }
    return NextResponse.json({ allowed: true, user_id:actor.userId, contextToken:signPasswordContext(actor,required?"required-submit":"recovery-submit") },{headers:noStore});
  } catch {
    return NextResponse.json({allowed:false,error:"Unable to verify password reset setup. Try again."},{status:503,headers:noStore});
  }
}

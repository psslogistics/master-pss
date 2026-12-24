import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { verifiedPasswordActor } from "@/lib/auth/password-recovery";

// Compatibility endpoint only. Never clear a required-password flag merely
// because someone can authenticate or invoke this old endpoint.
export async function POST() {
  try {
    const actor = await verifiedPasswordActor(await createClient());
    if (!actor) return NextResponse.json({error:"You must be signed in."},{status:401,headers:{"Cache-Control":"no-store"}});
    if (actor.mustChangePassword) return NextResponse.json({error:"Change your password using the secure reset form."},{status:409,headers:{"Cache-Control":"no-store"}});
    return NextResponse.json({ok:true,setup_complete:true},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return NextResponse.json({error:"Could not verify password setup."},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}

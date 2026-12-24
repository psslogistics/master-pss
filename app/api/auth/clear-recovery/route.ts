import { NextResponse } from "next/server";
import {RECOVERY_COOKIE,recoveryCookieOptions,validOrigin} from "@/lib/auth/password-recovery";
export async function POST(request:Request) {
  if(!validOrigin(request))return NextResponse.json({ok:false},{status:403,headers:{"Cache-Control":"no-store"}});
  const response=NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});
  response.cookies.set(RECOVERY_COOKIE,"",{...recoveryCookieOptions,maxAge:0});
  return response;
}

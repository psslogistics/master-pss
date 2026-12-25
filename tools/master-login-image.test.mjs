import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url),sharp=require("sharp");
test("login background is served as a smaller pixel-identical WebP",async()=>{
 const png=new URL("../public/auth-login-hero.png",import.meta.url),webp=new URL("../public/auth-login-hero.webp",import.meta.url);
 assert.ok(statSync(webp).size<statSync(png).size);
 const original=await sharp(readFileSync(png)).raw().toBuffer({resolveWithObject:true});const compressed=await sharp(readFileSync(webp)).raw().toBuffer({resolveWithObject:true});
 assert.deepEqual(compressed.info,original.info);assert.equal(compressed.data.equals(original.data),true);assert.match(readFileSync(new URL("../components/auth/auth-shell.tsx",import.meta.url),"utf8"),/auth-login-hero\.webp/);
});

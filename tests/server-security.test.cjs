"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const oldEnv = { ...process.env };
const salt = crypto.randomBytes(16).toString("hex");
const password = "security-integration-test-password-not-used-elsewhere";
process.env.ADMIN_USERNAME = "security-test";
process.env.ADMIN_PASSWORD_HASH = `scrypt:${salt}:${crypto.scryptSync(password,salt,64).toString("hex")}`;
process.env.NODE_ENV = "development";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.RENDER;
const {app,inspectImage,productFields} = require("../server");
let server, base;
test.before(async()=>{
  server=await new Promise(resolve=>{const started=app.listen(0,"127.0.0.1",()=>resolve(started));});
  base="http://127.0.0.1:"+server.address().port;
});
test.after(async()=>{
  if(server)await new Promise(resolve=>server.close(resolve));
  for(const key of ["ADMIN_USERNAME","ADMIN_PASSWORD_HASH","NODE_ENV","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","RENDER"]){
    if(oldEnv[key]===undefined)delete process.env[key];else process.env[key]=oldEnv[key];
  }
});
function request(route,{method="GET",json,cookie,csrf,headers={}}={}){
  const h={...headers};
  if(json!==undefined)h["content-type"]="application/json";
  if(cookie)h.cookie=cookie;
  if(csrf)h["x-csrf-token"]=csrf;
  return fetch(base+route,{method,headers:h,body:json===undefined?undefined:JSON.stringify(json)});
}
test("Storefront is available and sends protective headers",async()=>{
  const r=await request("/");
  assert.equal(r.status,200);
  const health=await request("/healthz");
  assert.equal(health.status,200);
  assert.deepEqual(await health.json(),{status:"ok"});
  const html=await r.text();
  assert.match(html,/Florería Florentina/);
  assert.equal(html.includes('<form id="contactForm"'),false);
  assert.equal(r.headers.get("x-frame-options"),"DENY");
  assert.equal(r.headers.get("x-content-type-options"),"nosniff");
  assert.match(r.headers.get("content-security-policy"),/script-src 'self'/);
  assert.equal(r.headers.get("x-powered-by"),null);
});
test("No anonymous inquiry writes; local fallback catalog stays accessible",async()=>{
  const catalog=await request("/api/products");
  assert.equal(catalog.status,200);
  assert.ok((await catalog.json()).length>0);
  for(const route of ["/api/inquiries","/api/inquiries-disabled"]){
    assert.equal((await request(route,{method:"POST",json:{name:"probe",email:"demo@invalid.test",message:"not written"}})).status,410);
  }
  const legacyPath=path.join(__dirname,"../data/inquiries.json");
  // This private runtime data file is deliberately not tracked in Git.
  if (fs.existsSync(legacyPath)) assert.equal(fs.readFileSync(legacyPath,"utf8").trim(),"[]");
});
test("Admin sessions are revocable and admin writes require CSRF and same origin",async()=>{
  assert.equal((await request("/api/admin/products")).status,401);
  assert.equal((await request("/api/admin/login",{method:"POST",json:{username:"security-test",password:"wrong"}})).status,401);
  const login=await request("/api/admin/login",{method:"POST",json:{username:"security-test",password}});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie");
  assert.match(cookie,/httponly/i);
  assert.match(cookie,/samesite=strict/i);
  const token=(await login.json()).csrfToken;
  assert.match(token,/^[0-9a-f]{64}$/);
  const session=await request("/api/admin/session",{cookie:cookie.split(";")[0]});
  assert.equal(session.status,200);
  assert.equal((await session.json()).authenticated,true);
  assert.equal((await request("/api/admin/logout",{method:"POST",cookie:cookie.split(";")[0]})).status,403);
  assert.equal((await request("/api/admin/logout",{method:"POST",csrf:token,cookie:cookie.split(";")[0],headers:{origin:"https://attacker.invalid"}})).status,403);
  assert.equal((await request("/api/admin/logout",{method:"POST",csrf:token,cookie:cookie.split(";")[0]})).status,200);
  assert.equal((await request("/api/admin/session",{cookie:cookie.split(";")[0]})).status,401);
});
test("Production never exposes legacy catalog fallback and enables HSTS",async()=>{
  const prev=process.env.NODE_ENV;process.env.NODE_ENV="production";
  try{
    assert.equal((await request("/products.js")).status,404);
    assert.equal((await request("/api/products/legacy")).status,404);
    assert.equal((await request("/api/products")).status,503);
    assert.match((await request("/")).headers.get("strict-transport-security"),/max-age=31536000/);
  }finally{process.env.NODE_ENV=prev;}
});
test("Fake image bytes and invalid product values are rejected",()=>{
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13]),Buffer.from("IHDR")]);
  assert.deepEqual(inspectImage({buffer:png,mimetype:"image/png"}),{ext:".png",mime:"image/png"});
  assert.equal(inspectImage({buffer:Buffer.from("<svg onload=alert(1)>"),mimetype:"image/png"}),null);
  assert.equal(inspectImage({buffer:png,mimetype:"image/jpeg"}),null);
  assert.ok(productFields({name:"Roses",price:"5.50"}).fields);
  assert.ok(productFields({name:"",price:"5.50"}).error);
  assert.ok(productFields({name:"Roses",price:"-1"}).error);
});

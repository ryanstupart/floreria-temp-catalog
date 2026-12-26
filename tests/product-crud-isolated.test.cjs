"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");

// Entirely isolated fake Supabase; these tests never contact live inventory.
const products = [], images = [], stored = new Map();
let failedRemoval = false, numImages = 0;
const PID = "c2f6c5c8-c4f7-4b06-8855-51d9ef293d43";
function table(name) {
  const state = name === "products" ? products : images;
  const q = {
    kind:"get", payload:null, columns:"*", filters:[], max:Infinity,
    select(columns) { this.columns = columns; return this; },
    insert(value) { this.kind = "insert"; this.payload = value; return this; },
    update(value) { this.kind = "update"; this.payload = value; return this; },
    delete() { this.kind = "delete"; return this; },
    eq(k,v) { this.filters.push([k,v]); return this; },
    order() { return this; },
    limit(v) { this.max = v; return this; },
    single() { const value=this.execute(); return Promise.resolve({...value,data:value.data[0] || null}); },
    maybeSingle() { return this.single(); },
    then(yes,no) { return Promise.resolve().then(()=>this.execute()).then(yes,no); },
    execute() {
      const selected = state.filter(row => this.filters.every(([k,v]) => row[k]===v));
      if (this.kind === "insert") {
        const input=Array.isArray(this.payload)?this.payload:[this.payload];
        const saved=input.map(x=>{
          const row={...x,id:x.id || (name==="products"?PID:"mock-img-"+(++numImages))};
          if(name==="products") row.created_at=new Date().toISOString();
          state.push(row);return row;
        });
        return {data:saved,error:null};
      }
      if(this.kind==="update") { for(const row of selected) Object.assign(row,this.payload);return {data:selected,error:null}; }
      if(this.kind==="delete") {
        for(const row of selected) state.splice(state.indexOf(row),1);
        if(name==="products") for(let i=images.length-1;i>=0;i--)
          if(selected.some(p=>p.id===images[i].product_id)) images.splice(i,1);
        return {data:selected,error:null};
      }
      const rows=selected.slice(0,this.max).map(row => {
        if(name==="products" && this.columns.includes("product_images("))
          return {...row,product_images:images.filter(x=>x.product_id===row.id)};
        return row;
      });
      return {data:rows,error:null};
    }
  };
  return q;
}
const fake={
  from:table,
  storage:{from(name){
    assert.equal(name,"product-images");
    return {
      async upload(p,b){stored.set(p,Buffer.from(b));return {error:null};},
      getPublicUrl(p){return {data:{publicUrl:"https://mock.invalid/"+p}};},
      async remove(ps){
        if(failedRemoval){failedRemoval=false;return {error:{message:"mock storage unavailable"}};}
        for(const p of ps)stored.delete(p);
        return {data:ps,error:null};
      }
    };
  }}
};
const before={...process.env};
const salt=crypto.randomBytes(16).toString("hex");
const secret="local-only-product-testing";
process.env.ADMIN_USERNAME="local-test";
process.env.ADMIN_PASSWORD_HASH="scrypt:"+salt+":"+crypto.scryptSync(secret,salt,64).toString("hex");
process.env.SUPABASE_URL="https://mock.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY="fake-service-key";
process.env.NODE_ENV="development";
delete process.env.RENDER;
const original=Module._load;
Module._load=function(name,parent,isMain){
  if(name==="@supabase/supabase-js")return {createClient:()=>fake};
  return original.apply(this,arguments);
};
let app;
try { ({app}=require("../server")); } finally {Module._load=original;}
let listener,base,cookie,csrf;
test.before(async()=>{
  listener=await new Promise(resolve=>{
    const server=app.listen(0,"127.0.0.1",()=>resolve(server));
  });
  base="http://127.0.0.1:"+listener.address().port;
});
test.after(async()=>{
  if(listener)await new Promise(resolve=>listener.close(resolve));
  for(const key of ["ADMIN_USERNAME","ADMIN_PASSWORD_HASH","SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY","NODE_ENV","RENDER"]){
      if(before[key]===undefined) delete process.env[key]; else process.env[key]=before[key];
  }
});
function request(route,method="GET",body,authenticated=true,withCsrf=true){
  const headers={};
  if(authenticated && cookie) headers.cookie=cookie;
  if(authenticated && withCsrf && csrf)headers["x-csrf-token"]=csrf;
  if(body && !(body instanceof FormData)){
    headers["content-type"]="application/json"; body=JSON.stringify(body);
  }
  return fetch(base+route,{method,headers,body});
}
const jpeg=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,0]);
function form(fields,photo=true) {
  const data=new FormData();
  for(const [k,v] of Object.entries(fields))data.append(k,String(v));
  if(photo)data.append("photos",new Blob([jpeg],{type:"image/jpeg"}),"mock-flower.jpg");
  return data;
}
test("Unauthenticated catalog changes are rejected",async()=>{
  assert.equal((await request("/api/admin/products")).status,401);
  assert.equal((await request("/api/admin/products","POST",
    form({name:"Rejected",price:"12"}),false)).status,401);
  assert.equal(products.length,0);
});
test("Admin CSRF and login work with isolated Supabase",async()=>{
  const login=await request("/api/admin/login","POST",{username:"local-test",password:secret},false);
  assert.equal(login.status,200);
  cookie=login.headers.get("set-cookie").split(";")[0];
  csrf=(await login.json()).csrfToken;
  assert.equal((await request("/api/admin/products","POST",
    form({name:"Rejected",price:"12"}),true,false)).status,403);
  assert.equal(products.length,0);
});
test("Admin creates, edits, hides and deletes a product with photos",async()=>{
  const create=await request("/api/admin/products","POST",
    form({name:"Mock Bouquet",description:"Testing only",price:"55.00",is_visible:"true"}));
  assert.equal(create.status,201);
  const created=await create.json();
  assert.equal(created.id,PID);
  assert.equal(created.images.length,1);
  assert.equal(stored.size,1);
  assert.equal((await (await request("/api/products")).json()).length,1);
  const patch=await request("/api/admin/products/"+PID,"PATCH",
    form({name:"Edited Mock Bouquet",is_visible:"false"},false));
  assert.equal(patch.status,200);
  assert.equal((await patch.json()).title,"Edited Mock Bouquet");
  assert.equal((await (await request("/api/products")).json()).length,0);
  const adminList=await (await request("/api/admin/products")).json();
  assert.equal(adminList.length,1);
  const imageUrl=adminList[0].images[0];
  failedRemoval=true;
  const blocked=await request("/api/admin/products/"+PID+"/images","DELETE",{imageUrl});
  assert.equal(blocked.status,500);
  assert.equal(images.length,1);
  assert.equal(stored.size,1);
  const removed=await request("/api/admin/products/"+PID+"/images","DELETE",{imageUrl});
  assert.equal(removed.status,200);
  assert.equal(images.length,0);
  assert.equal(stored.size,0);
  const updateWithPhoto=await request("/api/admin/products/"+PID,"PATCH",form({},true));
  assert.equal(updateWithPhoto.status,200);
  assert.equal(stored.size,1);
  const deleted=await request("/api/admin/products/"+PID,"DELETE");
  assert.equal(deleted.status,200);
  assert.equal(products.length,0);
  assert.equal(images.length,0);
  assert.equal(stored.size,0);
});

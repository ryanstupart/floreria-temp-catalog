"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRateLimiter } = require("../request-guard");
const { createInquiryStore } = require("../inquiry-store");
const { removeStoredPhotos } = require("../storage-security");

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    result: null,
    set(key, value) { this.headers[key.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.result = body; return this; }
  };
}

test("Public request budget limits bursts and gives Retry-After", () => {
  const guard = createRateLimiter({ limit: 2, windowMs: 60_000 });
  const req = { ip: "192.0.2.10" };
  for (let i = 0; i < 2; i++) {
    const res = makeResponse();
    let allowed = false;
    guard.middleware(req, res, () => { allowed = true; });
    assert.equal(allowed, true);
    assert.equal(res.statusCode, 200);
  }
  const rejected = makeResponse();
  let allowed = false;
  guard.middleware(req, rejected, () => { allowed = true; });
  assert.equal(allowed, false);
  assert.equal(rejected.statusCode, 429);
  assert.ok(Number(rejected.headers["retry-after"]) >= 1);
  assert.equal(rejected.headers["cache-control"], "no-store");
  assert.ok(!JSON.stringify(rejected.result).includes("192.0.2.10"));
  const other = makeResponse();
  guard.middleware({ip:"192.0.2.11"},other,()=>{ other.allowed=true; });
  assert.equal(other.allowed,true);
});

test("Request budget keeps bounded client state", () => {
  const guard=createRateLimiter({limit:1,windowMs:10_000,maxClients:3});
  for (let i=0;i<50;i++) {
    guard.middleware({ip:"198.51.100."+i},makeResponse(),()=>{});
  }
  assert.ok(guard.getClientCount()<=3);
  assert.throws(()=>createRateLimiter({limit:0,windowMs:10_000}),TypeError);
});

test("Historical inquiry store does not lose data when it is malformed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"florentina-inquiries-"));
  const file = path.join(dir,"private","inquiries.json");
  try {
    const store = createInquiryStore(file);
    assert.deepEqual(store.read(),[]);
    const records = [{id:"test-1",status:"new",message:"Test record only"}];
    store.write(records);
    assert.deepEqual(store.read(),records);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(file).mode & 0o777,0o600);
    }
    const corrupted = "[not valid json";
    fs.writeFileSync(file,corrupted);
    assert.throws(()=>store.read(),/refusing to overwrite/i);
    assert.equal(fs.readFileSync(file,"utf8"),corrupted);
    assert.throws(()=>store.write("invalid"),TypeError);
    assert.throws(()=>store.write(records),/refusing to overwrite/i);
    assert.equal(fs.readFileSync(file,"utf8"),corrupted);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("Historical inquiry store rejects non-array documents", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"florentina-inquiries-"));
  const file=path.join(dir,"items.json");
  try {
    fs.writeFileSync(file,'{"objects": []}');
    assert.throws(()=>createInquiryStore(file).read(),/not an array/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("Product photo cleanup reports failures and ignores null legacy URLs", async () => {
  const calls = [];
  const storage = {from(bucket) {
    assert.equal(bucket, "product-images");
    return {remove:async(paths)=>{
      calls.push(paths);
      return { data: [], error: null };
    }};
  }};
  assert.deepEqual(await removeStoredPhotos(storage,"product-images",[null,"",undefined]),{removed:0});
  assert.equal(calls.length,0);
  assert.deepEqual(await removeStoredPhotos(storage,"product-images",["p/one.webp","p/one.webp","p/two.jpg"]),{removed:2});
  assert.deepEqual(calls[0],["p/one.webp","p/two.jpg"]);
  const failure = {from(){return {remove:async()=>({error:{message:"Storage unavailable"}})};}};
  await assert.rejects(removeStoredPhotos(failure,"product-images",["p/one.webp"]),/could not delete/i);
  await assert.rejects(removeStoredPhotos(storage,"product-images","bad"),TypeError);
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  assertSafeRoot, safeExtension, storageBackupName, fetchPages, exportCatalog,
  approvedExternalUrl, canonicalCatalogImageUrl, wixOriginalCandidate, downloadExternalImage
} = require("../scripts/backup-catalog.cjs");

test("Backup paths reject public web directory", async () => {
  const publicDir = path.resolve(__dirname, "../public");
  assert.throws(() => assertSafeRoot(publicDir), /public/i);
  assert.throws(() => assertSafeRoot(path.join(publicDir, "backups")), /public/i);
  assert.equal(safeExtension("flowers/photo.webp"), ".webp");
  assert.equal(safeExtension("flowers/photo.svg"), ".bin");
  assert.match(storageBackupName("../../escape.png", 2), /^00002-[0-9a-f]{20}\.png$/);
});

test("Catalog backup writes verified local JSON and Supabase-owned image file", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "florentina-backup-"));
  let reads = 0;
  let downloaded = 0;
  const client = {
    from(table) {
      return {
        select() { return this; },
        order() { return this; },
        async range(start) {
          reads++;
          assert.equal(start, 0);
          if (table === "products") return { data: [{ id: "flower1", name: "Roses", is_visible: true }], error: null };
          if (table === "product_images") return { data: [
            { id: "img1", product_id: "flower1", image_url: "https://example.test/img1", storage_path: "flower1/photo.png" },
            { id: "img2", product_id: "flower1", image_url: "https://example.test/external.jpg", storage_path: null }
          ], error: null };
          throw Error("Unknown table");
        }
      };
    },
    storage: { from(bucket) {
      assert.equal(bucket, "product-images");
      return { download: async (storagePath) => {
        assert.equal(storagePath, "flower1/photo.png");
        downloaded++;
        return { data: new Blob([Buffer.from("test image bytes")]), error: null };
      } };
    } }
  };
  try {
    const { directory, counts } = await exportCatalog({
      client, outputRoot: path.join(temp, "private-backups"),
      projectUrl: "https://development-example.supabase.co", externalMode: "skip"
    });
    assert.equal(reads, 2);
    assert.equal(downloaded, 1);
    assert.deepEqual(counts, {
      products: 1, product_images: 2,
      downloaded_supabase_files: 1, downloaded_external_files: 0,
      external_image_urls_not_downloaded: 1,
      failed_external_images: 0
    });
    const manifest = JSON.parse(await fs.readFile(path.join(directory, "catalog.json"), "utf8"));
    assert.equal(manifest.project_host, "development-example.supabase.co");
    assert.equal(manifest.backup_status, "metadata_only");
    assert.equal(manifest.products[0].name, "Roses");
    assert.equal(manifest.stored_files.length, 1);
    const image = await fs.readFile(path.join(directory, manifest.stored_files[0].backup_file));
    assert.equal(crypto.createHash("sha256").update(image).digest("hex"), manifest.stored_files[0].sha256);
    assert.equal(image.toString(), "test image bytes");
    if (process.platform !== "win32") {
      assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
      assert.equal((await fs.stat(path.join(directory, "catalog.json"))).mode & 0o777, 0o600);
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test("Catalog export never claims a completed backup on storage failure", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"florentina-backup-"));
  const client={
    from(table) { return {select(){return this;},order(){return this;},async range(){
      return {data:table==="products"?[{id:"p"}]:[{id:"i",storage_path:"p/photo.jpg"}],error:null};
    }}; },
    storage:{from(){return {download:async()=>({data:null,error:{message:"not found"}})};}}
  };
  try {
    await assert.rejects(
      exportCatalog({client,outputRoot:temp,projectUrl:"https://dev.supabase.co"}),
      /Backup incomplete/
    );
    const dirs=await fs.readdir(temp);
    assert.equal(dirs.length,1);
    assert.match(dirs[0],/\.partial$/);
  } finally {
    await fs.rm(temp,{recursive:true,force:true});
  }
});

test("Squarespace CDN photos are downloaded only from approved HTTPS origin", async () => {
  const valid="https://images.squarespace-cdn.com/content/v1/example/photo.jpg?format=750w";
  assert.equal(approvedExternalUrl(valid),valid);
  for(const url of [
    "http://images.squarespace-cdn.com/pic.jpg",
    "https://127.0.0.1/internal",
    "https://images.squarespace-cdn.com.evil.invalid/image.jpg",
    "https://example.com/image.jpg",
    "https://images.squarespace-cdn.com:8080/pic.jpg",
    "https://user:pass@images.squarespace-cdn.com/pic.jpg"
  ]) assert.throws(()=>approvedExternalUrl(url),/not approved/);
  const jpg=Buffer.from([0xff,0xd8,0xff,0xe0,0x00,0x00]);
  const fakeFetch=async(url,options)=>{
    assert.equal(url,valid);
    assert.equal(options.redirect,"error");
    return new Response(jpg,{status:200,headers:{"content-type":"image/jpeg","content-length":String(jpg.length)}});
  };
  const data=await downloadExternalImage(valid,fakeFetch);
  assert.equal(data.extension,".jpg");
  assert.deepEqual(data.bytes,jpg);
  await assert.rejects(
    downloadExternalImage(valid,async()=>new Response("<html>Error</html>",{status:200,headers:{"content-type":"text/html"}})),
    /valid JPEG/i
  );
  await assert.rejects(
    downloadExternalImage(valid,async()=>new Response(jpg,{status:200,headers:{"content-type":"image/jpeg","content-length":String(20*1024*1024)}})),
    /size limit/
  );
});

test("External Squarespace assets are recorded in catalog backup with hashes", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"florentina-backup-cdn-"));
  const url="https://images.squarespace-cdn.com/content/v1/example/test.jpg";
  const jpg=Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02]);
  const client={
    from(table) {return {select(){return this;},order(){return this;},async range(){
      return {data:table==="products"?[{id:"flower"}]:[{id:"photo",product_id:"flower",storage_path:null,image_url:url}],error:null};
    }};},
    storage:{from(){throw new Error("No Supabase objects expected");}}
  };
  try {
    const {directory,counts}=await exportCatalog({
      client,projectUrl:"https://floreria-test.supabase.co",outputRoot:temp,
      externalFetcher:async()=>new Response(jpg,{status:200,headers:{"content-type":"image/jpeg"}})
    });
    assert.equal(counts.downloaded_external_files,1);
    assert.equal(counts.external_image_urls_not_downloaded,0);
    assert.equal(counts.failed_external_images,0);
    const manifest=JSON.parse(await fs.readFile(path.join(directory,"catalog.json"),"utf8"));
    assert.equal(manifest.downloaded_external_files.length,1);
    const entry=manifest.downloaded_external_files[0];
    const bytes=await fs.readFile(path.join(directory,entry.backup_file));
    assert.deepEqual(bytes,jpg);
    assert.equal(entry.sha256,crypto.createHash("sha256").update(jpg).digest("hex"));
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test("Squarespace HTTP 400 retries only supported format variants", async () => {
  const url = "https://images.squarespace-cdn.com/content/v1/test/demo.webp";
  const jpg=Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02]);
  const attempts=[];
  const result=await downloadExternalImage(url,async(requestUrl)=>{
    attempts.push(requestUrl);
    if(attempts.length===1) return new Response("bad",{status:400});
    return new Response(jpg,{status:200,headers:{"content-type":"image/jpeg"}});
  });
  assert.equal(attempts.length,2);
  assert.equal(attempts[0],url);
  assert.match(attempts[1],/format=1500w/);
  assert.equal(result.extension,".jpg");
  assert.equal(result.fetched_url,attempts[1]);
  const allRejected=[];
  await assert.rejects(downloadExternalImage(url,async(u)=>{
    allRejected.push(u);
    return new Response("bad",{status:400});
  }),/HTTP 400/);
  assert.equal(allRejected.length,3);
});

test("Bad Squarespace photos do not prevent catalog JSON export or hide missing images", async () => {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"florentina-incomplete-cdn-"));
  const ok="https://images.squarespace-cdn.com/content/v1/example/ok.jpg";
  const broken="https://images.squarespace-cdn.com/content/v1/example/broken.jpg";
  const jpg=Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02]);
  const client={
    from(table){return {select(){return this;},order(){return this;},async range(){
      return {data:table==="products"?[{id:"one"}]:[
        {id:"broken",product_id:"one",image_url:broken,storage_path:null},
        {id:"good",product_id:"one",image_url:ok,storage_path:null}
      ],error:null};
    }};},
    storage:{from(){throw new Error("No storage images expected")}}
  };
  try {
    const result=await exportCatalog({
      client, outputRoot:temp, projectUrl:"https://dev.supabase.co",
      externalFetcher:async(url)=>{
        if(url.includes("/broken.jpg")) return new Response("bad",{status:400});
        return new Response(jpg,{status:200,headers:{"content-type":"image/jpeg"}});
      }
    });
    assert.equal(result.status,"incomplete");
    assert.match(result.directory,/\.incomplete$/);
    assert.equal(result.counts.products,1);
    assert.equal(result.counts.product_images,2);
    assert.equal(result.counts.downloaded_external_files,1);
    assert.equal(result.counts.failed_external_images,1);
    const manifest=JSON.parse(await fs.readFile(path.join(result.directory,"catalog.json"),"utf8"));
    assert.equal(manifest.backup_status,"incomplete");
    assert.equal(manifest.failed_external_images.length,1);
    assert.equal(manifest.failed_external_images[0].image_id,"broken");
    assert.match(manifest.failed_external_images[0].reason,/HTTP 400/);
    assert.equal(manifest.downloaded_external_files.length,1);
    const saved=await fs.readFile(path.join(result.directory,manifest.downloaded_external_files[0].backup_file));
    assert.deepEqual(saved,jpg);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test("Wix-origin Squarespace URLs retry exact original Wix media filename", async () => {
  const file="3ade5f_0353e3bc89d64d0bbb39c341a0337cf8~mv2.webp";
  const url="https://images.squarespace-cdn.com/content/v1/example/abc/"+file.replace("~","%7E");
  const expected="https://static.wixstatic.com/media/"+file;
  assert.equal(wixOriginalCandidate(url), expected);
  assert.equal(wixOriginalCandidate("https://images.squarespace-cdn.com/content/v1/example/demo.webp"),null);
  assert.throws(()=>wixOriginalCandidate("https://example.com/"+file),/not approved/);
  const webp=Buffer.concat([Buffer.from("RIFF"),Buffer.alloc(4),Buffer.from("WEBP"),Buffer.alloc(4)]);
  const attempts=[];
  const result=await downloadExternalImage(url,async(requestUrl)=>{
    attempts.push(requestUrl);
    if(requestUrl.startsWith("https://images.squarespace-cdn.com/")) return new Response("Bad Request",{status:400});
    assert.equal(requestUrl,expected);
    return new Response(webp,{status:200,headers:{"content-type":"image/webp"}});
  });
  assert.equal(attempts.length,4);
  assert.equal(result.fetched_url,expected);
  assert.equal(result.extension,".webp");
  assert.deepEqual(result.bytes,webp);
});

test("Repeated identical Squarespace image URLs resolve to one canonical URL", async () => {
  const a = "https://images.squarespace-cdn.com/content/v1/example/image.webp";
  const b = "https://images.squarespace-cdn.com/content/v1/example/other.webp";
  assert.equal(canonicalCatalogImageUrl(a + " " + a), a);
  assert.equal(canonicalCatalogImageUrl(a + "  " + a + "\n" + a), a);
  assert.equal(canonicalCatalogImageUrl("  " + a + " "), a);
  assert.throws(() => canonicalCatalogImageUrl(a + " " + b), /different URLs/);
  assert.throws(() => canonicalCatalogImageUrl(a + " https://127.0.0.1/secret"), /not approved/);

  const original = a + " " + a + " " + a;
  const jpg = Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02]);
  let calls=0;
  const result = await downloadExternalImage(original, async (url) => {
    calls++;
    assert.equal(url, a);
    return new Response(jpg,{status:200,headers:{"content-type":"image/jpeg"}});
  });
  assert.equal(calls,1);
  assert.equal(result.fetched_url,a);
  assert.deepEqual(result.bytes,jpg);
});

test("Duplicate URL product records are included in a complete photo backup", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "florentina-duplicate-url-"));
  const original="https://images.squarespace-cdn.com/content/v1/example/duplicate.webp";
  const records=[
    {id:"classic-dollar",product_id:"p1",image_url:original+" "+original,storage_path:null},
    {id:"funeral",product_id:"p2",image_url:original+" "+original+" "+original,storage_path:null}
  ];
  const jpg = Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02]);
  let downloaded=0;
  const client={
    from(table){return {select(){return this;},order(){return this;},async range(){
      return {data:table==="products"?[{id:"p1"},{id:"p2"}]:records,error:null};
    }};},
    storage:{from(){throw new Error("No Supabase-owned media");}}
  };
  try {
    const result=await exportCatalog({
      client,outputRoot:temp,projectUrl:"https://demo.supabase.co",
      externalFetcher:async(url)=>{
        assert.equal(url,original);
        downloaded++;
        return new Response(jpg,{status:200,headers:{"content-type":"image/jpeg"}});
      }
    });
    assert.equal(downloaded,2);
    assert.equal(result.status,"complete");
    assert.equal(result.counts.downloaded_external_files,2);
    assert.equal(result.counts.failed_external_images,0);
    const manifest=JSON.parse(await fs.readFile(path.join(result.directory,"catalog.json"),"utf8"));
    assert.equal(manifest.backup_status,"complete");
    assert.equal(manifest.downloaded_external_files.length,2);
    assert.equal(manifest.failed_external_images.length,0);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

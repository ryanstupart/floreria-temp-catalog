"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  assertSafeRoot, safeExtension, storageBackupName, fetchPages, exportCatalog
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
      projectUrl: "https://development-example.supabase.co"
    });
    assert.equal(reads, 2);
    assert.equal(downloaded, 1);
    assert.deepEqual(counts, {
      products: 1, product_images: 2,
      downloaded_supabase_files: 1, external_image_urls_not_downloaded: 1
    });
    const manifest = JSON.parse(await fs.readFile(path.join(directory, "catalog.json"), "utf8"));
    assert.equal(manifest.project_host, "development-example.supabase.co");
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

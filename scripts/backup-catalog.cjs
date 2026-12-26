#!/usr/bin/env node
"use strict";

/**
 * Read-only catalog and Supabase Storage backup.
 * Run from a trusted local computer with .env credentials; never from CI with
 * production keys. No database writes, no product updates, no customer PII.
 *
 * Supabase Free projects do not have managed daily backups. An independent
 * off-site backup is still required; this local export is only one copy.
 */
require("dotenv").config();
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");

const PAGE_SIZE = 500;
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "product-images";

function assertSafeRoot(root) {
  const resolved = path.resolve(root);
  const publicDir = path.resolve(__dirname, "..", "public");
  if (resolved === publicDir || resolved.startsWith(publicDir + path.sep)) {
    throw new Error("Backups must not be saved beneath the publicly served /public directory.");
  }
  return resolved;
}

function safeExtension(storagePath) {
  const extension = path.extname(storagePath || "").toLowerCase();
  return [".jpg", ".jpeg", ".png", ".webp"].includes(extension) ? extension : ".bin";
}

function storageBackupName(storagePath, index) {
  return String(index).padStart(5, "0") + "-" +
    crypto.createHash("sha256").update(storagePath).digest("hex").slice(0, 20) +
    safeExtension(storagePath);
}

async function fetchPages(client, table) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await client.from(table)
      .select("*").order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error("Unable to export " + table + ": " + error.message);
    if (!Array.isArray(data)) throw new Error("Invalid response from " + table);
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
    if (offset > 1_000_000) throw new Error("Unexpectedly large table; use pg_dump instead.");
  }
}

async function exportCatalog({ client, outputRoot, projectUrl, bucket = BUCKET }) {
  const root = assertSafeRoot(outputRoot);
  const normalizedUrl = new URL(projectUrl);
  if (normalizedUrl.protocol !== "https:") {
    throw new Error("Expected an HTTPS Supabase URL.");
  }

  const products = await fetchPages(client, "products");
  const productImages = await fetchPages(client, "product_images");
  const now = new Date().toISOString();
  const folder = "florentina-" + now.replace(/[:.]/g, "-") + "-" +
    crypto.randomBytes(4).toString("hex");
  const staging = path.join(root, "." + folder + ".partial");
  const completed = path.join(root, folder);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await fs.mkdir(staging, { mode: 0o700 });
  await fs.mkdir(path.join(staging, "storage"), { mode: 0o700 });

  const stored = [];
  const external = [];
  try {
    for (const [index, row] of productImages.entries()) {
      if (!row.storage_path) {
        external.push({ image_id: row.id, image_url: row.image_url || null });
        continue;
      }
      const download = await client.storage.from(bucket).download(row.storage_path);
      if (download.error || !download.data) {
        throw new Error("Storage download failed for image " + row.id + ": " +
          (download.error?.message || "no data returned"));
      }
      const bytes = Buffer.from(await download.data.arrayBuffer());
      const backupFile = storageBackupName(row.storage_path, index);
      await fs.writeFile(path.join(staging, "storage", backupFile), bytes, {
        mode: 0o600, flag: "wx"
      });
      stored.push({
        image_id: row.id,
        storage_path: row.storage_path,
        backup_file: "storage/" + backupFile,
        byte_length: bytes.length,
        sha256: crypto.createHash("sha256").update(bytes).digest("hex")
      });
    }

    const manifest = {
      schema_version: 1,
      exported_at: now,
      project_host: normalizedUrl.hostname,
      bucket,
      counts: {
        products: products.length,
        product_images: productImages.length,
        downloaded_supabase_files: stored.length,
        external_image_urls_not_downloaded: external.length
      },
      warnings: [
        "This is a catalog export, not a full pg_dump or database backup.",
        "External image URLs are listed but their bytes are not included.",
        "Customer inquiries and auth data are deliberately excluded.",
        "Store a copy offline/off-site, with encryption and access controls."
      ],
      products,
      product_images: productImages,
      stored_files: stored,
      external_images: external
    };

    const output = JSON.stringify(manifest, null, 2) + "\n";
    await fs.writeFile(path.join(staging, "catalog.json"), output, {
      mode: 0o600, flag: "wx"
    });
    const persisted = JSON.parse(await fs.readFile(path.join(staging, "catalog.json"), "utf8"));
    if (persisted.counts.products !== products.length ||
        persisted.counts.product_images !== productImages.length) {
      throw new Error("Catalog backup verification failed.");
    }
    await fs.rename(staging, completed);
    return { directory: completed, counts: manifest.counts };
  } catch (error) {
    // Keep partial files for troubleshooting; never label them a completed backup.
    throw new Error("Backup incomplete (partial directory: " + staging + "): " + error.message);
  }
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in a private local .env file.");
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const root = process.env.BACKUP_ROOT || path.join(__dirname, "..", "private-backups");
  const result = await exportCatalog({ client, outputRoot: root, projectUrl: url });
  process.stdout.write("Catalog backup completed at " + result.directory + "\n");
  process.stdout.write(JSON.stringify(result.counts, null, 2) + "\n");
  process.stdout.write("Important: store an encrypted off-site copy. No customer inquiries exported.\n");
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write("Catalog backup failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}

module.exports = { assertSafeRoot, safeExtension, storageBackupName, fetchPages, exportCatalog };

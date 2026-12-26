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

const MAX_EXTERNAL_BYTES = 15 * 1024 * 1024;
const APPROVED_EXTERNAL_HOSTS = new Set(["images.squarespace-cdn.com", "static.wixstatic.com"]);

function approvedExternalUrl(raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.port || !APPROVED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("External image hostname is not approved for this backup.");
  }
  return parsed.href;
}

// Some Squarespace imports keep their original Wix Media Manager filenames.
// Retry the canonical Wix CDN location only when the basename matches the
// exact public Wix media-id pattern. This does not modify site product URLs.
function wixOriginalCandidate(raw) {
  const source = new URL(approvedExternalUrl(raw));
  if (source.hostname !== "images.squarespace-cdn.com") return null;
  let filename;
  try {
    filename = decodeURIComponent(source.pathname.split("/").pop() || "");
  } catch (_) {
    return null;
  }
  if (!/^[a-f0-9]{6}_[a-f0-9]{32}~mv2\.(?:jpg|jpeg|png|webp)$/i.test(filename)) return null;
  return approvedExternalUrl("https://static.wixstatic.com/media/" + encodeURIComponent(filename));
}

// Some historical catalog rows have the identical CDN URL repeated two or
// three times with spaces between copies. Accept only identical, explicitly
// allowlisted URL repetitions; never silently choose between different images.
function canonicalCatalogImageUrl(raw) {
  if (typeof raw !== "string" || raw.length > 8192) {
    throw new Error("Catalog image URL is missing or unreasonably long.");
  }
  const pieces = raw.trim().split(/\\s+/).filter(Boolean);
  if (!pieces.length || pieces.length > 8) {
    throw new Error("Invalid number of catalog image URLs.");
  }
  const urls = pieces.map(approvedExternalUrl);
  if (new Set(urls).size !== 1) {
    throw new Error("Catalog image record contains different URLs; manual review required.");
  }
  return urls[0];
}

function imageFormat(bytes, mime) {
  if (mime === "image/jpeg" && bytes.length >= 3 &&
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  if (mime === "image/png" && bytes.length >= 8 &&
      bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return ".png";
  if (mime === "image/webp" && bytes.length >= 12 &&
      bytes.toString("ascii",0,4) === "RIFF" &&
      bytes.toString("ascii",8,12) === "WEBP") return ".webp";
  throw new Error("The external URL did not return a valid JPEG, PNG or WebP image.");
}

async function downloadExternalImage(raw, fetcher = globalThis.fetch) {
  const originalUrl = canonicalCatalogImageUrl(raw);
  // Squarespace publishes explicit image-size URL variants. Some originals
  // return 400 while a supported size variant can still be retrieved.
  const urls = [originalUrl];
  for (const format of ["1500w", "1000w"]) {
    const variant = new URL(originalUrl);
    variant.searchParams.set("format", format);
    if (!urls.includes(variant.href)) urls.push(variant.href);
  }
  const wixUrl = wixOriginalCandidate(originalUrl);
  if (wixUrl && !urls.includes(wixUrl)) urls.push(wixUrl);
  let lastError;
  for (const url of urls) {
    const response = await fetcher(approvedExternalUrl(url), {
      redirect: "error", // Prevent trusted CDN URLs redirecting to untrusted hosts.
      signal: AbortSignal.timeout(25_000),
      headers: { Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8" }
    });
    if (!response.ok) {
      lastError = new Error("External CDN request failed (HTTP " + response.status + ")");
      if ([400, 404].includes(response.status)) continue;
      throw lastError;
    }
    const mime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > MAX_EXTERNAL_BYTES) throw new Error("External image exceeds the backup size limit.");
    if (!response.body || !response.body.getReader) throw new Error("Missing external image response stream.");
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_EXTERNAL_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error("External image exceeds the backup size limit.");
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks);
    return { bytes, extension: imageFormat(bytes, mime), mime, fetched_url: url };
  }
  throw lastError || new Error("External CDN image unavailable.");
}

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

async function exportCatalog({ client, outputRoot, projectUrl, bucket = BUCKET, externalMode = "download", externalFetcher = globalThis.fetch }) {
  if (!["download","skip"].includes(externalMode)) throw new Error("Unsupported external image backup mode.");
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
  await fs.mkdir(path.join(staging, "external"), { mode: 0o700 });

  const stored = [];
  const external = [];
  const downloadedExternal = [];
  const failedExternal = [];
  try {
    for (const [index, row] of productImages.entries()) {
      if (!row.storage_path) {
        if (externalMode === "skip") {
          external.push({ image_id: row.id, image_url: row.image_url || null });
          continue;
        }
        // A failed external CDN download must not prevent export of other rows,
        // and must NEVER be reported as a fully complete photo backup.
        try {
          if (!row.image_url) throw new Error("Image has no downloadable URL.");
          // Block unapproved hosts, redirects, oversized files, and fake images.
          const { bytes, extension, mime, fetched_url } = await downloadExternalImage(row.image_url, externalFetcher);
          const file = String(index).padStart(5, "0") + "-" +
            crypto.createHash("sha256").update(row.image_url).digest("hex").slice(0, 20) +
            extension;
          await fs.writeFile(path.join(staging, "external", file), bytes, { mode: 0o600, flag: "wx" });
          downloadedExternal.push({
            image_id: row.id,
            image_url: row.image_url,
            fetched_url,
            backup_file: "external/" + file,
            mime,
            byte_length: bytes.length,
            sha256: crypto.createHash("sha256").update(bytes).digest("hex")
          });
        } catch (error) {
          // Do not persist a raw exception object, headers, or credentials.
          // Source URLs are already stored as catalog image URLs.
          failedExternal.push({
            image_id: row.id,
            image_url: row.image_url || null,
            reason: String(error?.message || "Image unavailable").slice(0, 200)
          });
        }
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
      backup_status: failedExternal.length ? "incomplete" : externalMode === "skip" ? "metadata_only" : "complete",
      project_host: normalizedUrl.hostname,
      bucket,
      counts: {
        products: products.length,
        product_images: productImages.length,
        downloaded_supabase_files: stored.length,
        downloaded_external_files: downloadedExternal.length,
        external_image_urls_not_downloaded: external.length,
        failed_external_images: failedExternal.length
      },
      warnings: [
        "This is a catalog export, not a full pg_dump or database backup.",
        "Failed Squarespace image downloads appear in failed_external_images and are not backed up.",
        "Squarespace image-size variants are tried after HTTP 400/404; image availability is not guaranteed.",
        "Customer inquiries and auth data are deliberately excluded.",
        "Store a copy offline/off-site, with encryption and access controls."
      ],
      products,
      product_images: productImages,
      stored_files: stored,
      downloaded_external_files: downloadedExternal,
      external_images_not_downloaded: external,
      failed_external_images: failedExternal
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
    const resultPath = failedExternal.length ? completed + ".incomplete" : completed;
    await fs.rename(staging, resultPath);
    return { directory: resultPath, counts: manifest.counts, status: manifest.backup_status, failures: failedExternal };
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
  const externalMode = process.env.BACKUP_EXTERNAL_IMAGES === "0" ? "skip" : "download";
  const result = await exportCatalog({ client, outputRoot: root, projectUrl: url, externalMode });
  process.stdout.write("Catalog export status: " + result.status + "\n");
  process.stdout.write("Catalog export directory: " + result.directory + "\n");
  process.stdout.write(JSON.stringify(result.counts, null, 2) + "\n");
  if (result.failures.length) {
    process.stderr.write("WARNING: " + result.failures.length + " CDN photos are MISSING from this export.\n");
    process.stderr.write("See failed_external_images inside catalog.json for image IDs, URLs and HTTP errors.\n");
    for (const f of result.failures.slice(0, 5)) {
      process.stderr.write("Failed photo " + f.image_id + ": " + f.reason + "\n");
    }
    process.exitCode = 2;
  } else if (result.status === "metadata_only") {
    process.stdout.write("Metadata-only export; remote images intentionally not copied.\n");
  }
  process.stdout.write("Store an encrypted off-site copy. No customer inquiries exported.\n");
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write("Catalog backup failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}

module.exports = { assertSafeRoot, safeExtension, storageBackupName, fetchPages, exportCatalog, approvedExternalUrl, canonicalCatalogImageUrl, wixOriginalCandidate, imageFormat, downloadExternalImage };

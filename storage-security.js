"use strict";

/**
 * Prevent silent orphaned public product photos when Supabase Storage refuses
 * deletion. A successful Storage API call cannot be made transactional with a
 * Postgres row deletion; verify and report errors instead of ignoring them.
 */
async function removeStoredPhotos(storageClient, bucket, paths) {
  if (!Array.isArray(paths)) throw new TypeError("Storage paths must be an array.");
  const uniquePaths = [...new Set(paths.filter(p => typeof p === "string" && p.length > 0))];
  if (!uniquePaths.length) return { removed: 0 };
  const result = await storageClient.from(bucket).remove(uniquePaths);
  if (result?.error) {
    throw new Error("Supabase Storage could not delete the selected file(s).");
  }
  return { removed: uniquePaths.length };
}

module.exports = { removeStoredPhotos };

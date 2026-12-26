"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

/**
 * Compatibility store for historical admin inquiries.
 * Public inquiry endpoints remain disabled.
 * Configure INQUIRY_DATA_FILE on a persistent, backed-up disk before relying on
 * this store for long-term customer data.
 */
function createInquiryStore(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("A file path is required.");
  }
  const target = path.resolve(filePath);
  function read() {
    let raw;
    try {
      raw = fs.readFileSync(target, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    let values;
    try {
      values = JSON.parse(raw);
    } catch (error) {
      throw new Error("The existing inquiry store is malformed; refusing to overwrite it.", { cause: error });
    }
    if (!Array.isArray(values)) {
      throw new Error("The existing inquiry store is not an array; refusing to overwrite it.");
    }
    return values;
  }
  function write(inquiries) {
    if (!Array.isArray(inquiries)) throw new TypeError("An array of inquiries is required.");
    // Refuse to overwrite malformed historical files. All callers are expected
    // to read/modify/write, and this check protects direct library uses too.
    read();
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temporary = target + "." + crypto.randomBytes(10).toString("hex") + ".tmp";
    try {
      fs.writeFileSync(temporary, JSON.stringify(inquiries, null, 2), {
        mode: 0o600, flag: "wx"
      });
      fs.renameSync(temporary, target);
      // A previous unprotected file might have been world-readable; tighten it.
      fs.chmodSync(target, 0o600);
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) { /* already renamed or missing */ }
      throw error;
    }
  }
  return { read, write };
}

module.exports = { createInquiryStore };

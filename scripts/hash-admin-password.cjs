#!/usr/bin/env node
"use strict";
// Securely hashes a password typed without terminal echo. Never writes a password to disk.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

if (!process.stdin.isTTY) {
  console.error("Run this script in your own interactive Terminal to enter a private password.");
  process.exit(1);
}
let password = "";
try {
  process.stdout.write("New admin password (not shown): ");
  execFileSync("stty", ["-echo"], { stdio: [process.stdin, "ignore", "inherit"] });
  const input = Buffer.alloc(1);
  while (fs.readSync(0, input, 0, 1, null) === 1) {
    const char = input.toString();
    if (char === "\n" || char === "\r") break;
    if (password.length >= 1024) throw Error("Password is too long.");
    password += char;
  }
} finally {
  try { execFileSync("stty", ["echo"], { stdio: [process.stdin, "ignore", "inherit"] }); } catch (_e) { /* no tty */ }
  process.stdout.write("\n");
}
if (password.length < 16) {
  console.error("Use at least 16 characters, preferably a password-manager generated password.");
  process.exit(1);
}
const salt = crypto.randomBytes(16).toString("hex");
crypto.scrypt(password, salt, 64, { maxmem: 32 * 1024 * 1024 }, (error, hash) => {
  password = "";
  if (error) { console.error("Unable to hash password:", error.message); process.exitCode = 1; return; }
  process.stdout.write("\nCopy this into ADMIN_PASSWORD_HASH (or ADMIN_SECONDARY_PASSWORD_HASH):\n");
  process.stdout.write(`scrypt:${salt}:${hash.toString("hex")}\n`);
  process.stdout.write("\nStore the hash in your secret manager/Render environment, not in Git.\n");
});

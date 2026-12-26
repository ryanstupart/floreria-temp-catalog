"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);

const SESSION_TTL = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 500;
const ATTEMPT_WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const COOKIE_NAME = "floreria_admin_access";
const DUMMY_SALT = "cfa1c8269eef68d2e9aa52ed75db99c2";
const DUMMY_HASH = Buffer.alloc(64);
const sessions = new Map();
const attempts = new Map();

// Deliberately exclude IP addresses, usernames, passwords, hashes, and cookies.
// Render can alert on these fixed, low-cardinality audit event names.
function audit(event, level = "warn") {
  const line = JSON.stringify({ component: "florentina_auth", event });
  if (level === "info") console.info(line);
  else console.warn(line);
}

function parseHash(value) {
  if (typeof value !== "string") return null;
  const parts = value.trim().split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt" || !/^[a-f0-9]{32}$/i.test(parts[1]) || !/^[a-f0-9]{128}$/i.test(parts[2])) return null;
  return { salt: parts[1], expected: Buffer.from(parts[2], "hex") };
}

async function verifyPassword(password, formattedHash) {
  const saved = parseHash(formattedHash);
  const salt = saved ? saved.salt : DUMMY_SALT;
  const expected = saved ? saved.expected : DUMMY_HASH;
  const received = await scrypt(password, salt, expected.length, { maxmem: 32 * 1024 * 1024 });
  return Boolean(saved && crypto.timingSafeEqual(received, expected));
}

function adminUsers(env) {
  return [
    { username: env.ADMIN_USERNAME || "admin", hash: env.ADMIN_PASSWORD_HASH, name: "Admin" },
    { username: env.ADMIN_SECONDARY_USERNAME, hash: env.ADMIN_SECONDARY_PASSWORD_HASH, name: env.ADMIN_SECONDARY_NAME || "Additional Admin" }
  ].filter(user => user.username && parseHash(user.hash));
}

function cleanCaches() {
  const now = Date.now();
  for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
  for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  while (attempts.size > 4000) attempts.delete(attempts.keys().next().value);
}

function cookieOptions(req) {
  // Render terminates TLS at its proxy. NODE_ENV=production is the main guard.
  const secure = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER) || req.secure;
  return { httpOnly: true, secure, sameSite: "strict", path: "/api/admin", maxAge: SESSION_TTL, priority: "high" };
}

function safeOrigin(req) {
  const fetchSite = req.get("sec-fetch-site");
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) return false;
  const origin = req.get("origin");
  if (!origin) return true; // CSRF header is still mandatory for authenticated mutations.
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.host.toLowerCase() === req.get("host").toLowerCase() &&
      parsed.protocol === `${req.protocol}:`;
  } catch (_error) {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  const session = typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? sessions.get(token) : null;
  if (!session || session.expiresAt <= Date.now()) {
    if (token) sessions.delete(token);
    return res.status(401).json({ error: "Authentication required." });
  }
  req.adminSession = session;
  return next();
}

function protectAdmin(req, res, next) {
  res.set("Cache-Control", "no-store");
  if (!safeOrigin(req)) {
    audit("admin_origin_rejected");
    return res.status(403).json({ error: "Invalid request origin." });
  }
  if (req.path === "/login" && req.method === "POST") return next();
  return requireAdmin(req, res, () => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const csrf = req.get("x-csrf-token");
      const expected = req.adminSession.csrf;
      if (typeof csrf !== "string" || !/^[a-f0-9]{64}$/.test(csrf) ||
          !crypto.timingSafeEqual(Buffer.from(csrf, "hex"), Buffer.from(expected, "hex"))) {
        audit("admin_csrf_rejected");
        return res.status(403).json({ error: "Invalid CSRF token. Refresh the admin dashboard." });
      }
    }
    next();
  });
}

async function login(req, res) {
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const users = adminUsers(process.env);
  if (!users.length) {
    audit("admin_credentials_unconfigured");
    return res.status(503).json({ error: "Admin credentials have not been securely configured." });
  }
  if (!username || !password || username.length > 100 || password.length > 1024) {
    return res.status(401).json({ error: "Invalid username or password." });
  }
  cleanCaches();
  const key = crypto.createHash("sha256").update(`${req.ip || "unknown"}\0${username.toLowerCase()}`).digest("hex");
  const ipKey = crypto.createHash("sha256").update(`ip\0${req.ip || "unknown"}`).digest("hex");
  const now = Date.now();
  const recent = attempts.get(key);
  const ipAttempts = attempts.get(ipKey);
  if ((recent && recent.count >= MAX_ATTEMPTS && recent.until > now) ||
      (ipAttempts && ipAttempts.count >= 20 && ipAttempts.until > now)) {
    const until = Math.max(recent?.until || 0, ipAttempts?.until || 0);
    res.set("Retry-After", String(Math.max(1, Math.ceil((until - now) / 1000))));
    audit("admin_login_throttled");
    return res.status(429).json({ error: "Too many attempts. Try again later." });
  }
  const user = users.find(entry => entry.username === username);
  let valid = false;
  try { valid = await verifyPassword(password, user?.hash); } catch (error) {
    console.error("Unable to verify admin credentials:", error.message);
    return res.status(500).json({ error: "Login temporarily unavailable." });
  }
  if (!user || !valid) {
    const count = (recent?.until > now ? recent.count : 0) + 1;
    attempts.set(key, { count, until: now + ATTEMPT_WINDOW });
    attempts.set(ipKey, { count: (ipAttempts?.until > now ? ipAttempts.count : 0) + 1, until: now + ATTEMPT_WINDOW });
    return res.status(401).json({ error: "Invalid username or password." });
  }
  attempts.delete(key);
  const oldToken = req.cookies?.[COOKIE_NAME];
  if (oldToken) sessions.delete(oldToken);
  cleanCaches();
  const token = crypto.randomBytes(32).toString("hex");
  const csrf = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { name: user.name, username, csrf, expiresAt: Date.now() + SESSION_TTL });
  res.cookie(COOKIE_NAME, token, cookieOptions(req));
  audit("admin_login_succeeded", "info");
  return res.json({ success: true, name: user.name, csrfToken: csrf });
}

function session(req, res) {
  return res.json({ authenticated: true, name: req.adminSession.name, csrfToken: req.adminSession.csrf });
}

function logout(req, res) {
  const token = req.cookies?.[COOKIE_NAME];
  if (token) sessions.delete(token);
  const options = cookieOptions(req);
  delete options.maxAge;
  res.clearCookie(COOKIE_NAME, options);
  // Clear legacy readable name cookie on upgrade (not used for authentication).
  res.clearCookie("floreria_admin_name", { path: "/" });
  audit("admin_logout", "info");
  return res.json({ success: true });
}

module.exports = { parseHash, verifyPassword, protectAdmin, login, session, logout, safeOrigin };

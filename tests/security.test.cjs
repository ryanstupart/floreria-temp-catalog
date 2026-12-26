"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const security = require("../security");

function request({ method = "POST", urlPath = "/login", token, csrf, origin, username = "owner", password = "a-test-password-no-one-uses", ip = "192.0.2.11" } = {}) {
  const headers = { host: "localhost:3000" };
  if (csrf) headers["x-csrf-token"] = csrf;
  if (origin) headers.origin = origin;
  return {
    path: urlPath,
    method,
    protocol: "http",
    ip,
    secure: false,
    body: { username, password },
    cookies: token ? { floreria_admin_access: token } : {},
    get(key) { return headers[key.toLowerCase()] || undefined; }
  };
}
function response() {
  return {
    statusCode: 200,
    headers: {},
    cookieData: null,
    clearData: null,
    set(key, value) { this.headers[key] = value; return this; },
    status(n) { this.statusCode = n; return this; },
    json(data) { this.data = data; return this; },
    cookie(name, token, options) { this.cookieData = { name, token, options }; return this; },
    clearCookie(name, options) { this.clearData = { name, options }; return this; }
  };
}
function guard(req) {
  const res = response();
  let allowed = false;
  security.protectAdmin(req, res, () => { allowed = true; });
  return { res, allowed, req };
}

const oldUsername = process.env.ADMIN_USERNAME;
const oldHash = process.env.ADMIN_PASSWORD_HASH;
const oldSecondary = process.env.ADMIN_SECONDARY_USERNAME;
const oldSecondaryHash = process.env.ADMIN_SECONDARY_PASSWORD_HASH;
const password = "a-test-password-no-one-uses";
const salt = crypto.randomBytes(16).toString("hex");
process.env.ADMIN_USERNAME = "owner";
process.env.ADMIN_PASSWORD_HASH = `scrypt:${salt}:${crypto.scryptSync(password,salt,64).toString("hex")}`;
delete process.env.ADMIN_SECONDARY_USERNAME;
delete process.env.ADMIN_SECONDARY_PASSWORD_HASH;
process.once("exit", () => {
  if (oldUsername === undefined) delete process.env.ADMIN_USERNAME; else process.env.ADMIN_USERNAME = oldUsername;
  if (oldHash === undefined) delete process.env.ADMIN_PASSWORD_HASH; else process.env.ADMIN_PASSWORD_HASH = oldHash;
  if (oldSecondary === undefined) delete process.env.ADMIN_SECONDARY_USERNAME; else process.env.ADMIN_SECONDARY_USERNAME = oldSecondary;
  if (oldSecondaryHash === undefined) delete process.env.ADMIN_SECONDARY_PASSWORD_HASH; else process.env.ADMIN_SECONDARY_PASSWORD_HASH = oldSecondaryHash;
});

test("Malformed credentials and default values are rejected", async () => {
  assert.equal(security.parseHash("plain-text-password"), null);
  assert.equal(await security.verifyPassword("anything", "plain-text-password"), false);
  assert.equal(await security.verifyPassword("wrong", process.env.ADMIN_PASSWORD_HASH), false);
  assert.equal(await security.verifyPassword(password, process.env.ADMIN_PASSWORD_HASH), true);
});

test("Session is random and CSRF is required for state-changing admin operations", async () => {
  const invalid = guard(request({ method: "GET", urlPath: "/products" }));
  assert.equal(invalid.res.statusCode, 401);
  const res = response();
  await security.login(request({ ip: "192.0.2.12" }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.cookieData.token, /^[a-f0-9]{64}$/);
  assert.equal(res.cookieData.options.httpOnly, true);
  assert.equal(res.cookieData.options.sameSite, "strict");
  assert.match(res.data.csrfToken, /^[a-f0-9]{64}$/);
  const token = res.cookieData.token;
  const missing = guard(request({ urlPath: "/products", token }));
  assert.equal(missing.res.statusCode, 403);
  const wrong = guard(request({ urlPath: "/products", token, csrf: "a".repeat(64) }));
  assert.equal(wrong.res.statusCode, 403);
  const good = guard(request({ urlPath: "/products", token, csrf: res.data.csrfToken }));
  assert.equal(good.allowed, true);
  assert.equal(good.req.adminSession.name, "Admin");
  const get = guard(request({ method: "GET", urlPath: "/products", token }));
  assert.equal(get.allowed, true);
  const crossSite = guard(request({ urlPath: "/products", token, csrf: res.data.csrfToken, origin: "https://attacker.invalid" }));
  assert.equal(crossSite.res.statusCode, 403);
  const out = response();
  security.logout(request({ token }), out);
  assert.equal(out.clearData.name, "floreria_admin_name");
  assert.equal(guard(request({ method: "GET", urlPath: "/products", token })).res.statusCode, 401);
});

test("Invalid passwords are throttled without revealing account existence", async () => {
  const bad = { username: "owner", password: "incorrect-password", ip: "192.0.2.130" };
  for (let i = 0; i < 5; i++) {
    const res = response();
    await security.login(request(bad), res);
    assert.equal(res.statusCode, 401);
  }
  const res = response();
  await security.login(request(bad), res);
  assert.equal(res.statusCode, 429);
  assert.ok(Number(res.headers["Retry-After"]) > 0);
});

test("Source no longer publishes fixed credentials, tokens, or live disabled-form writes", () => {
  const root = path.join(__dirname, "..");
  const src = fs.readFileSync(path.join(root,"server.js"),"utf8");
  const index = fs.readFileSync(path.join(root,"public/index.html"),"utf8");
  const readme = fs.readFileSync(path.join(root,"README.md"),"utf8");
  const sample = fs.readFileSync(path.join(root,".env.example"),"utf8");
  assert.ok(!src.includes("temporary-admin-token-change-this"));
  assert.ok(!src.includes("ADMIN_TOKEN"));
  assert.ok(!src.includes("sendInquiryEmail(inquiry)"));
  assert.ok(!src.includes("resend.emails.send"));
  assert.ok(!src.includes("ADMIN_PASSWORD ||"));
  assert.ok(!readme.includes("Flowers1234") && !sample.includes("Flowers1234"));
  assert.ok(!index.includes('<form id="contactForm"'));
  assert.ok(!index.includes('onclick="'));
  assert.ok(src.includes('app.post("/api/inquiries-disabled", inquiriesDisabled)'));
  assert.ok(src.includes('adminSecurity.protectAdmin'));
});

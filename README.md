# Florería Florentina — Secure storefront

Existing public catalog, Supabase-backed inventory, and florist administration. The online inquiry form is **disabled** until a secure opt-in submission workflow is implemented.

## Local development

Use **Node.js 20+**:

```bash
npm install
cp .env.example .env
node scripts/hash-admin-password.cjs
```

Copy the generated `scrypt:...` hash into `ADMIN_PASSWORD_HASH` in `.env`, set `ADMIN_USERNAME` and run:

```bash
npm start
```

Open `http://localhost:3000/` (shop) and `http://localhost:3000/admin` (admin). If Supabase is not configured, the shop uses the legacy catalog for **local testing only**. Admin product management requires Supabase.

## Admin security

- No built-in usernames/passwords, no fixed token or test credentials. Every administrator needs a distinct, randomly generated password and Scrypt hash.
- Set `ADMIN_PASSWORD_HASH` and, if needed, `ADMIN_SECONDARY_USERNAME`, `ADMIN_SECONDARY_PASSWORD_HASH`, and `ADMIN_SECONDARY_NAME`.
- Never paste passwords into chat, commits, screenshots, tickets, or logs. Use the terminal password hasher, a password manager, and Render's secret environment-variable controls.
- Sessions are random, HttpOnly, Strict SameSite cookies, valid for eight hours. Restarting the single-instance Node process revokes existing sessions; logout revokes its session immediately. All admin write routes require a per-session CSRF header.
- Login attempts are rate-limited in memory. For multi-instance scale-out, replace in-memory sessions and rate limits with a shared Redis-backed service.
- Admin login deliberately responds with 503 until a valid hash is configured. Set it **before** shipping these changes to production.

## Production migration — do not skip

1. Rotate all historical admin passwords in Render. Previously published credentials must be considered compromised, even if removed from the current source; they remain in Git history.
2. Create new, unique Scrypt hashes using `node scripts/hash-admin-password.cjs` locally, then configure `ADMIN_PASSWORD_HASH` and any secondary account hash in the **Render production service** as secret values. Remove old `ADMIN_PASSWORD` and `ADMIN_TOKEN` variables after migration. Do not share actual values.
3. Back up `data/inquiries.json` and Supabase before changing the production service. Render ephemeral filesystem data is not durable; move historical inquiries to a managed database when feasible.
4. Install the audited lockfile with `npm ci`. Re-run `npm audit --omit=dev`, `npm run test:security`, and authenticated browser tests before merging.
5. Deploy from a reviewed security PR only after verification that the admin login and product management work with the new hashes.
6. Confirm security headers, session expiry, CSRF rejection, and disabled public message endpoints using a browser and API smoke tests.

## Dependencies and environment

Express, Multer, cookie-parser, body-parser, proxy-addr and qs have been updated to audited versions. `package-lock.json` was regenerated in GitHub Actions on December 26, 2026. The production-only npm audit on the generated lockfile reported **zero known advisories** at that time. `npm ci` passed in that CI environment. Re-run both checks regularly as advisories change.

Development service and production branch should remain separate. Do not force-merge unrelated feature branches, especially unfinished bouquet-builder work.

## Security notes

See `SECURITY_AUDIT.md` for findings, test coverage, and residual issues.

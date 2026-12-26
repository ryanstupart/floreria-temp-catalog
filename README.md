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


## Follow-up security protections (Phase 2)

The proposed `security/phase2-defense-in-depth` branch introduces bounded API request budgets, safer historical inquiry storage, new security monitoring events, weekly dependency scanning, and an optional public `/healthz` liveness endpoint.

- `GET /healthz` returns `{"status":"ok"}` without exposing secrets. It checks whether the Node server is running, not whether Supabase is available.
- Public `/api/products` requests are limited to **90 requests per minute per IP**; `/api/admin` requests are limited to **300 requests per five minutes per IP**. Excessive requests get HTTP 429 with a `Retry-After` header. The password-guess guard remains stricter. These limits are stored in memory and are not sufficient for a distributed DDoS.
- Historical inquiries can optionally use `INQUIRY_DATA_FILE` pointing to a private persistent, backed-up storage path. File writes are atomic, permissions are private on Unix-like systems, and corrupt inquiry JSON is not replaced with an empty list.
- The empty `data/inquiries.json` file is no longer tracked in Git. It was already excluded by `.gitignore`; past commits are unchanged.
- `npm run test:security` covers the request budgets and inquiry store in addition to the existing security checks.
- Refer to `docs/SECURITY_OPERATIONS.md` and `docs/supabase-readonly-security-audit.sql` for the remaining manual Supabase, recovery, photo metadata and account-access checks.

These phase-two changes should be reviewed and tested against a **staging** environment before merging into production. They do not automatically reopen public inquiry forms or change the live database.


## Back up the catalog before release

Supabase's Free organization plan does not include the managed daily database backups available on paid plans. This branch adds a read-only local catalog export:

```bash
# Use a local, private .env with the credentials for the exact project to back up.
npm ci
npm run backup:catalog
```

This creates `private-backups/florentina-<timestamp>-<random>/` with a verified `catalog.json`, Supabase Storage images, and **photographs from the trusted Squarespace image CDN**. External URLs from other hosts are rejected by default rather than silently downloaded. Run `BACKUP_EXTERNAL_IMAGES=0 npm run backup:catalog` only if you intentionally want metadata without the external image files. Backup folders are ignored by Git. Encrypt an off-site copy and use a complete Supabase `db dump` for full database recovery. Never commit secret keys or backup content.

**Important:** The connected Supabase project is `floreria-florentina-dev` at `https://efskqtgahdvuwdeqskhy.supabase.co`. To establish whether the same project serves Render production, visually compare this public hostname with the `SUPABASE_URL` configured on Render's Environment page. The Render plugin intentionally reports only variable names, not their values. Do not disclose your service-role key.

Phase 2 also checks for errors from Supabase Storage when deleting images; failed remote photo deletion is no longer silently ignored. Existing public image URLs cannot be revoked merely by hiding products.

### Handling Squarespace image HTTP 400 during a backup

The image CDN may reject the original URL. The backup script first retries **supported Squarespace image-size URLs** (`format=1500w`, then `format=1000w`) while keeping the HTTPS host allowlist and image/size validation. If an image still cannot be fetched, it **does not abort the remaining catalog export**. It saves the product metadata and any other recovered photos in an explicitly named `*.incomplete` directory, records each problem in `catalog.json → failed_external_images`, and exits with status 2. An incomplete photo backup is **not** a complete disaster-recovery backup.

After updating this branch, run:

```bash
cd ~/Downloads/florentina-security-backup
git pull --ff-only origin security/phase2-defense-in-depth
npm ci
npm run backup:catalog
```

To get a complete **metadata-only export** (no images), use `BACKUP_EXTERNAL_IMAGES=0 npm run backup:catalog` on macOS/Linux. This preserves catalog rows and image URLs but **not the photos themselves**. Do not delete previous `.partial`/ `.incomplete` backup directories until their useful files are accounted for.

#### Recovery of Wix-origin photos

In the connected catalog, 225 of 228 product-image links include Wix-style `~mv2` media filenames embedded in Squarespace URLs. If Squarespace returns HTTP 400 or 404 even with a supported image-size parameter, the downloader also attempts the **exact corresponding original** at `https://static.wixstatic.com/media/<wix-media-id>` (with strict hexadecimal filename validation and an explicit host allowlist). The recovered file is saved locally; no production URL or database row is rewritten. This fallback is not guaranteed to work if the original Wix asset is gone.

The export includes `backup_status`, `failed_external_images`, and `downloaded_external_files` in its JSON manifest. A missing image keeps the export explicitly marked `incomplete`, and the script exits with a warning/nonzero status instead of declaring a finished photo backup.


## 2027 storefront (development first)

The evergreen storefront is served as individual HTML pages, with English
at /, /about, /catalog and /contact, and Spanish at /es, /es/nosotros,
/es/catalogo and /es/contacto. Product detail pages use the existing visible
catalog IDs. Existing product names are preserved; the inventory currently
has one description field, so untranslated English descriptions are not
repeated on Spanish detail pages. No catalog data or authentication settings
are changed by this update.

The public pages use canonical production URLs, reciprocal language links,
local Florist structured data, social preview tags, a production sitemap,
and server-rendered catalog content. Development and other hosts receive
noindex directives. The private admin and API endpoints also receive
noindex directives. Search engine or AI answer visibility is not guaranteed.

Admin > Website Analytics reports estimated visits, page views, visible-page
engagement time, contact-link clicks (not completed inquiries or sales),
page and language totals, and daily activity (UTC) for 7, 30 or 90 days.
Analytics uses first-party aggregate counts, no third-party tag, no stored
visitor IDs, contact information, search terms or message contents. A
sessionStorage marker estimates visits; Do Not Track and Global Privacy
Control are respected. Automated traffic can still influence reported counts.
Data older than 90 days is pruned on activity or report reads.

By default analytics writes private aggregate JSON under data/analytics.json.
On Render without a persistent disk, this storage can reset at redeploy.
To retain metrics across deploys, configure ANALYTICS_DATA_FILE to a
private path on an existing persistent disk (not under public/). This
feature is designed for a single instance; do not share the file between
multiple workers. A configured path is not proof that the disk is persistent.
No new paid disk or shared Supabase schema changes are included.

Run npm run test:storefront and npm run test:security before promotion.

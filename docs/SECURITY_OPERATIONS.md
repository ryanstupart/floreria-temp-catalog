## Confirmed production connection — December 26, 2026

The owner compared the production Render `SUPABASE_URL` hostname with `efskqtgahdvuwdeqskhy.supabase.co` and confirmed they match. Therefore the connected Supabase project's audited permission migration applies to the live application database, not just a separate development database. The matching hostname was user-confirmed, not independently read from Render (which intentionally exposes environment variable names, not secret values).

Post-confirmation read-only checks: **228 products**, **228 product image records**, **0 inquiry records**; `anon` cannot `TRUNCATE` or `INSERT` product rows and cannot `SELECT` inquiry rows; RLS-governed public catalog `SELECT` remains permitted; the server `service_role` retains product insertion. No further live database mutations were performed.

Before releasing Phase 2, run the real backup command on a trusted local computer with the private `.env`, preserve an encrypted off-site copy, and perform authenticated product/photo CRUD checks with nonproduction test records. Do **not** test destructive operations on the 228 live products.

# Florería Florentina — Security Operations & Remaining Owner Checks

_Last updated: December 26, 2026._

## Changes in security phase 2

- Public catalog and admin APIs have bounded per-client request budgets suitable for the current single-instance deployment. A 429 includes a `Retry-After` value.
- Admin photo upload requests now limit field counts and field lengths in addition to per-file sizes and file counts.
- A non-sensitive `GET /healthz` liveness endpoint is available. It checks only the Node process; **it does not check Supabase availability**.
- The legacy `data/inquiries.json` file is no longer tracked in the repository. If a local record store is used, writes are private (0600), atomic, and malformed files are not silently replaced with empty records.
- Weekly security regression CI and dependency update pull requests have been added. Treat Dependabot PRs as proposals that still require review and tests.

## Data retention and backups — before merging

The existing inquiry system is historically file-backed, with public submission endpoints deliberately disabled. On Render, the normal application filesystem is ephemeral. Do not rely on it to retain customer data across deploys.

**Before releasing phase 2**: inspect or back up any existing historical inquiries outside the repository. The tracked file being removed was verified to be an empty array, but files existing at runtime or in past commits may be different. This change does not erase Git history.

An optional `INQUIRY_DATA_FILE` path may point to a private, **persistently mounted and backed-up** file; do not set it to a public/static directory. For long-term management, the better path is a securely designed Supabase migration with controlled retention and tested recovery.

Do not re-enable online inquiry forms before implementing spam protection, validation and intentional delivery behavior.

## Supabase security checks (manual, read-only first)

This application uses a server-side Supabase service-role key, which normally bypasses Row Level Security (RLS). Keep it **only** on the server; never ship it to HTML, JS bundles, client logs or source control.

Using the Supabase dashboard's SQL editor, run the separate read-only file `docs/supabase-readonly-security-audit.sql` and inspect the returned data. It reviews table RLS status, grants, policies, and storage configuration without changing the database.

Owner action:

1. Confirm production `SUPABASE_SERVICE_ROLE_KEY` is stored as a secret and has not been committed/shared.
2. Review the `products`, `product_images` tables and the `product-images` storage bucket. Decide explicitly which product images should be public.
3. Confirm anon/authenticated roles cannot mutate products or upload images without proper authorization.
4. Make a Supabase backup and test restoration before any RLS or storage-policy changes.
5. If RLS is missing/weak, design an audited migration **from the current schema and actual policies**; do not blindly execute generic `ALTER TABLE` scripts.
6. Verify storage objects are removed when product images are deleted, and that admin uploads work after any bucket-policy change.

No Supabase policies have been modified by this repository PR.

## Authentication and application security

- Keep each administrator's password unique, with Scrypt hash in Render environment secrets.
- Require multi-factor authentication on GitHub, Render and Supabase accounts.
- Review collaborator roles and remove stale account access.
- Sessions and rate limits are in memory. If the Render service scales above one instance, move them to a shared durable store such as Redis before scaling.
- Review Render logs for login throttling, 403s and unexpected admin activity. The application emits fixed, privacy-preserving `florentina_auth` events such as `admin_login_throttled`, `admin_csrf_rejected`, and `admin_login_succeeded`. These events intentionally contain no username, IP address, password, hash, cookie, or customer message. Set Render alerts for unusual surges.
- Avoid logging passwords, session cookies, hashes, bearer tokens, request bodies or customer messages.
- Consider WAF/CDN-level abuse defenses for distributed traffic spikes; in-process request limiting is not a DDoS mitigation.
- Restrict `PUBLIC_SITE_URL` and allowed origin settings when adding any new third-party frontend providers.

## Image privacy

Current product uploads validate allowed file types, basic image signatures and upload sizes; **the backend does not strip EXIF/GPS metadata or fully decode uploaded images**. If photographers upload images taken on location, strip geolocation/EXIF metadata before uploading or implement a reviewed server-side image processing pipeline (e.g. safe decoding/re-encoding with an actively maintained image library). This is not yet fixed by the phase-2 PR.

## Git history and operational notes

The old admin credentials were published in historical commits before the previous security fix. Removing them from the current branch does **not** remove them from Git history. Those credentials and the old token have already been replaced in Render; keep them revoked. If source history contains actual customer PII or active keys, use GitHub's supported sensitive-data removal process after inventory and coordination; avoid destructive force-pushes without a backup and impact assessment.

The `main` branch should require reviewed pull requests and successful security checks where your repository plan supports branch protection. The weekly dependency scan does not replace a penetration test, backup strategy, RLS review or secret-scanning service.

## Rollout verification

- `npm ci`
- `npm run test:security`
- `npm audit --omit=dev`
- In staging: sign in to `/admin` with a test account; list, edit and upload to test products; verify the original products are untouched.
- Confirm `GET /healthz` returns JSON status `ok`, catalog loads and request throttles produce HTTP 429 after excessive calls.
- Confirm public inquiry POST requests still return HTTP 410.
- Verify the exact Render commit reaches `live`, inspect error logs and check the public homepage.
- Only then consider merging and deploying to production.


## Live connected Supabase audit result — December 26, 2026

The connected Supabase project is named `floreria-florentina-dev` (project reference `efskqtgahdvuwdeqskhy`). The project is active, with 228 products, 228 product image rows, and 0 database inquiry rows when checked. All three tables have RLS enabled. The only public RLS policies allow reading visible products and their corresponding image records.

**Completed directly in this connected project:** a recorded migration `restrict_florentina_public_table_privileges` (version `20261226163237`) revoked `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, etc. from both `anon` and `authenticated` on these three tables. `SELECT` was explicitly restored for `products` and `product_images` only, and the existing RLS filters remain in place. Post-migration privilege checks confirm public writes/truncates are unavailable, while the server's `service_role` retains its required permissions. Source-review copy: `docs/supabase-public-privileges.sql`.

The product images storage bucket is intentionally public, has an 8 MB file size limit, and permits JPEG/PNG/WebP MIME types. **Public bucket objects can be fetched by URL even if a product is later hidden**; changing the bucket to private requires a designed authenticated or signed-URL delivery strategy, not a blanket switch.

**Caution:** The connected project name is `floreria-florentina-dev`. The production Render service's `SUPABASE_URL` secret value was not retrieved, so it is not yet verified whether this project also serves production. The separate production database, if any, should receive a corresponding audited migration after project identity and backups are confirmed. Do not assume this migration modified a different database.



## Backup preparation — Free-plan organization

Connected organization `Ignition Web Studios` is currently on the **Supabase Free plan**. According to Supabase's current official backup guidance, automatic daily managed backups are available to Pro/Team/Enterprise; Free-tier users should regularly create and store off-site exports. Confirm the plan and backup coverage for your actual *production-linked* project before relying on a recovery procedure.

The phase-two branch includes `scripts/backup-catalog.cjs`, a read-only catalog snapshot for a locally configured Supabase project:

```bash
npm ci
# In a private local .env, configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
npm run backup:catalog
```

This writes a private `private-backups/florentina-<timestamp>-<random>/` folder containing `catalog.json`, copies of Supabase Storage-backed images, and verified local image files fetched **only** from the trusted `images.squarespace-cdn.com` host. Redirects, non-HTTPS URLs, unexpected hosts, oversized responses, and non-image content are rejected. The currently connected database has 228 product image records; **all 228 image URLs are on Squarespace's CDN, and none have a Supabase `storage_path`**. The folder is Git-ignored. No customer inquiries or credentials are exported. Use `BACKUP_EXTERNAL_IMAGES=0` only for a deliberate URLs-only snapshot.

**Limitations:** It is not a complete PostgreSQL backup, does not back up Supabase Auth, infrastructure, RLS policies, bucket settings or all remote image content, and has not been executed with production credentials by the assistant. For comprehensive backups and recovery, follow Supabase's current `supabase db dump` procedure and back up Storage objects independently. Export to an encrypted off-site location and test a restore; never commit backups to Git.

Official documentation: https://supabase.com/docs/guides/platform/backups

## Confirm the project serving production

The Render tool can inspect **environment variable names**, but intentionally does not reveal their secret values. Do not attempt to print `SUPABASE_SERVICE_ROLE_KEY`.

Open the production Render service's **Environment** settings and find the hostname portion of `SUPABASE_URL` (not the service-role key). Compare it with the connected project's safe public URL:

```
https://efskqtgahdvuwdeqskhy.supabase.co
```

If it matches, the recorded development-project privilege fix also covers the database used by production. If it differs, identify the actual production project and review its RLS, grants and backups before applying a corresponding migration. **Do not copy the secret URL or API key into chat.** A screenshot should redact secret values.

## Storage-delete failure safeguard

Product image deletion now checks for Supabase Storage errors. If Storage refuses to delete a file, the app returns an error instead of silently discarding the image record. This prevents knowingly leaving an orphaned public file behind on storage deletion failures, but there is no cross-service transaction; a later database failure can still leave a broken image reference. The public bucket does not provide access revocation for URLs that have already been shared.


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

# Florería Florentina — Security audit and remediation

**Source examined:** Production ZIP from commit `451fe34dd2eb95bb8b3ff31cae9c65c5f50f84c8`, December 4, 2026. This review is a source-code assessment, not a penetration test or proof of compromise.

## Findings and fixes implemented in patched source

| Severity | Finding | Remediation |
| --- | --- | --- |
| Critical | Static known admin passwords in backend, README, and sample environment | Remove all built-in secrets; require owner-generated Scrypt hashes in environment, optional independent secondary admin |
| Critical | Fixed shared admin bearer cookie, predictable fallback | Unique 256-bit server-side session ID per login; 8-hour expiry; revocable logout; HttpOnly, Secure on HTTPS, Strict SameSite |
| Critical | `/api/inquiries-disabled` remained fully writable and could send email | Return HTTP 410 for both public inquiry paths; no submission, file persistence, or Resend call |
| High | Authenticated admin changes had no CSRF protection | Per-session random CSRF token in `X-CSRF-Token` on writes; same-origin request validation |
| High | Unlimited password guesses | Throttle failed logins; constant-time comparison of Scrypt hashes; no account enumeration details |
| High | Old Multer 1.x and Express 4.18.3 pinned in dependency manifest | Set patched version ranges (Express 4.22.3, Multer 2.5.0, cookie-parser 1.4.7) and overrides for body-parser 1.20.9, proxy-addr 2.0.8, and qs 6.17.2. Regenerated lockfile is included; `npm audit --omit=dev` found 0 known advisories in GitHub Actions on 2026-12-26. |
| High | Product upload accepted declared MIME/extension without verifying contents | Inspect JPEG/PNG/WebP magic bytes, restrict extensions from detected format, enforce upload limits |
| Medium | No CSP, HSTS, frame blocking or basic security headers | Add CSP, nosniff, HSTS for production, deny framing, restrictive permissions and referrer policy |
| Medium | Internal stack/error details exposed to admin API clients | Return generic 5xx responses while retaining server-side logging |
| Medium | Public catalog showed bundled fallback on zero visible Supabase products | Never republish legacy fallback in production on DB empty/error; hide legacy endpoint and static legacy script in production |
| High | Disabled public contact form performed implicit GET, leaking customer messages in URLs | Replace with safe click-to-call, email and WhatsApp contact links |
| Medium | Admin session determined from editable non-HttpOnly name cookie | Authenticate through protected `/api/admin/session`; no readable auth/name cookies |
| Medium | HTML injection risks in admin status labels and external image URL fields | Encode status labels, validate displayed image URL schemes, remove inline onclick |

## Important residual and deployment steps

1. **Credential rotation is mandatory.** Old passwords and tokens may still exist in repository history, logs, or Render environment. Removing strings from the current files does not invalidate them. Deploy only after replacing production values.
2. **Dependency audit time-limited.** GitHub Actions regenerated `package-lock.json`, installed dependencies with `npm ci`, and reported **zero known npm advisories** on 2026-12-26 (workflow run 51903608882). This is not a guarantee against unknown or future vulnerabilities. Continue to rerun `npm audit --omit=dev` in CI.
3. **Shared state:** Authentication and throttling are held in memory. Suitable for the current single-instance Render service; use persistent shared sessions/rate limiting if multiple instances are added.
4. **Historical inquiries:** `data/inquiries.json` is not a durable production data store. Preserve it and migrate to secure persistent storage with access controls, backups and retention rules. The old file is already in Git history; audit whether customer PII was ever committed.
5. **Supabase:** Confirm RLS, storage bucket policy, least-privilege service role management, backups, and revoke any leaked keys. The service-role key must remain server-side.
6. **Browser compatibility:** CSP allows inline CSS because of existing styles; a future CSS-only refactor could remove `'unsafe-inline'`. Verify all third-party image URLs, product galleries and local fonts under CSP.
7. **Security monitoring:** Add platform-level rate limiting and alerting, vulnerability scanning, request logs without secrets, and abuse detection. Current in-memory rate limiter does not protect a fleet of workers.
8. **Before production:** Perform authenticated administrative CRUD testing against a staging Supabase project, not the production database. Test that existing assets and all seasonal pages behave normally.

## Standards and sources

- Express security maintenance guidance: https://expressjs.com/en/advanced/best-practice-security.html
- Express October 2026 security advisories: https://expressjs.com/en/blog/2026-10-31-security-releases/
- Multer security releases: https://github.com/expressjs/multer/releases
- npm audit official documentation: https://docs.npmjs.com/cli/commands/npm-audit/
- OWASP session guidance: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- OWASP CSRF: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html

## Security acceptance tests

Run `node --test tests/security.test.cjs` for dependency-free unit tests; run `npm ci`, `npm run test:security` and `npm audit --omit=dev` on a machine with access to npm. The 2026-12-26 dependency audit and `npm ci` passed in GitHub Actions, but full authenticated website browser tests with a staging Supabase database remain necessary before merging to `main`.


## Phase 2 defense-in-depth work (pending review)

The `security/phase2-defense-in-depth` branch adds the following changes. These are **not deployed to production** unless the branch is separately reviewed and merged:

- Bounded request rate limits for catalog and admin API traffic. Login-specific password-guess throttling from Phase 1 remains in place.
- Tighter multipart upload limits for fields, field lengths, and header counts. Image decoding, EXIF stripping and full image sanitation are still not implemented.
- Private, atomic writes for historical inquiry JSON records with corruption detection. The empty tracked `data/inquiries.json` was removed from the branch; Git history has **not** been rewritten.
- `GET /healthz` process-level health indicator, which does **not** check Supabase health.
- Privacy-preserving admin authentication events that log event types only, not IPs, usernames, customer messages or credentials.
- Scheduled weekly dependency/security CI, prevention of tracking inquiry records, and Dependabot proposals for npm and Actions updates.
- Read-only Supabase security diagnostic SQL and an operator checklist in `docs/`. No remote Supabase policies, storage settings or customer records are modified.

### Remaining work outside the source-code PR

1. Verify real production Supabase RLS, grants and storage policies using the read-only SQL audit. Create a schema-specific migration only after reviewing the results.
2. Back up historical inquiry records and confirm whether customer information appears anywhere in past commits. Removing a tracked file now does not erase repository history.
3. Move any persistent customer records to a backed-up data store with retention and recovery procedures before enabling online inquiries.
4. Use CDN/WAF protections and a shared rate limiter/session store if traffic grows beyond the current single-instance Render deployment.
5. Strip location-bearing EXIF and other private metadata from uploaded product photos through a tested image processing pipeline.
6. Test authenticated product CRUD and upload flows against a **staging** Supabase project, plus desktop/mobile regression checks, before production deployment.

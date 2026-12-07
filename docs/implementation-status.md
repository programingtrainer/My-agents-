# Implementation status

## Completed foundation
- Native Android app scaffold using Kotlin and Jetpack Compose.
- Cyber Command dark theme and initial dashboard with five command centers.
- Cloudflare Worker API with health and agent catalog endpoints.
- 70-agent registry with approval required by default and no default tool permissions.
- Per-user provider-key storage schema and AES-256-GCM helper.
- Account registration, one-time Boss bootstrap, password login, logout, and current-session endpoint added to the Worker.
- Passwords are salted and hashed with PBKDF2-HMAC-SHA-256; only opaque session-token hashes are stored in D1.
- Login failures are throttled by a hash of normalized email and Cloudflare client IP.
- Provider status now requires an authenticated session and queries only the signed-in user's rows.
- Authenticated save/replace and delete endpoints for per-user provider keys; keys are encrypted before storage and never returned to clients.
- Android sign-in, registration, one-time Boss setup, dashboard navigation, and per-user provider-key management UI added.
- Android bearer sessions are encrypted at rest using an Android Keystore AES-GCM key; the app API client requires HTTPS.

## Not implemented or deployed yet
- D1 database creation, binding, and migrations have not been applied to a live database.
- BOSS_SETUP_CODE secret has not been configured.
- A live provider connectivity test is still pending.
- Android API URL configuration and live backend connection verification.
- Provider request routing using the authenticated user's decrypted key.
- First-run setup wizard, task approvals, audit events, and reports.
- Automated backend tests, Android build verification, and Cloudflare deployment.

## Authentication and credential security rules
- Derive the account ID only from the verified session. Never trust a client-supplied user ID.
- Store password hashes and salts only; never log or return password material.
- Store only SHA-256 hashes of random opaque session tokens. Session tokens expire after 30 days and are revoked on logout.
- The Boss account can be bootstrapped once using the BOSS_SETUP_CODE Worker secret; there is no default Boss password in source control.
- Set BOSS_SETUP_CODE using Wrangler secrets before using the Boss bootstrap endpoint. Do not commit it or send it in chat.
- Login throttling is applied to repeated failures per email/IP pair. Add edge-level rate limiting before public production launch.
- Provider keys are encrypted with AES-256-GCM and remain isolated by user ID and provider.
- Keep USER_KEYS_ENCRYPTION_KEY as a Cloudflare Worker secret; never commit it or include it in the APK.
- Never log provider keys, request bodies containing keys, decrypted values, passwords, or authorization headers.
- Use prepared D1 statements with bound parameters.
- D1 migrations are repository files only until explicitly applied to a configured database.

## Other security rules
- Never put provider keys in Android resources, BuildConfig, source code, or Git.
- External actions must require explicit user approval and be logged.

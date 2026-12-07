# MY AGENTS authentication and account portal

## Account website

The Cloudflare Worker serves the MY AGENTS account portal at `/`. Users can:
- Create an account with an email address and password (12–128 characters).
- Sign in with email and password.
- Continue with Google using the OAuth 2.0 authorization-code flow.
- Open their personal dashboard and generate one unique Boss Passcode.

The Google OAuth callback must be configured as the exact redirect URI:
`https://YOUR-WORKER-HOST/v1/auth/google/callback`

Configure these Worker settings:
- `GOOGLE_CLIENT_ID` — Google OAuth web client ID.
- `GOOGLE_REDIRECT_URI` — exact HTTPS callback URL above.
- `GOOGLE_CLIENT_SECRET` — Worker secret; never commit it or send it in chat.

Google sign-in requests only `openid email profile`. The Worker validates the OAuth state using a short-lived, HttpOnly, Secure, SameSite=Lax cookie and a hashed state record in D1. It checks the verified email from Google's user-info endpoint. Existing email/password accounts are not silently linked to a Google identity; a user with an existing email account should continue using that account.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | / | MY AGENTS account portal |
| GET | /v1/auth/google/start | Begin Google sign-in |
| GET | /v1/auth/google/callback | Complete Google sign-in |
| POST | /v1/auth/register | Create an email/password account |
| POST | /v1/auth/login | Start an email/password session |
| GET | /v1/auth/me | Return the current session's user |
| POST | /v1/auth/logout | Revoke the current session |
| GET | /v1/boss-passcode/status | Check whether this account has a Boss Passcode |
| POST | /v1/boss-passcode | Generate the account's one-time Boss Passcode |
| POST | /v1/boss-passcode/login | Sign in using a Boss Passcode |
| GET | /v1/providers/status | Return only the signed-in user's provider-key configured flags |

Successful registration and login responses return an opaque bearer token once, plus an expiry timestamp and safe user profile. Android stores the bearer token using platform-backed encrypted storage and sends it as `Authorization: Bearer <token>`. Never log or display session tokens.

## Boss Passcode rules
- Each account can generate one Boss Passcode.
- The code is generated server-side using cryptographically secure randomness.
- Codes are normalized and SHA-256 hashed before storage; the database has a unique index on the hash, so duplicate codes are rejected by the database.
- The plaintext code is returned only at creation time. The dashboard cannot reveal it again.
- The generated code is 20 characters, displayed in groups for readability. Treat it like a login credential and do not share it.
- Passcode login is rate-limited by client IP. Edge-level rate limiting should also be enabled before public launch.
- The code is an account credential for entering the app. All agent data and API-key access remain scoped to the authenticated account.

## Password and session design
- Email/password accounts use PBKDF2-HMAC-SHA-256 with a fresh 16-byte salt and 310,000 iterations.
- Session tokens are random 256-bit opaque values; only SHA-256 token hashes are stored.
- Sessions expire after 30 days and are deleted on logout.
- Repeated failed email/password logins are throttled per normalized email and Cloudflare client IP.

## Deployment prerequisites
1. Create a Cloudflare D1 database and bind it as `DB` in `backend/wrangler.toml`.
2. Apply migrations `0001`, `0002`, and `0003` in order.
3. Set `USER_KEYS_ENCRYPTION_KEY` as a Worker secret containing Base64 for exactly 32 cryptographically random bytes before enabling provider-key save endpoints.
4. Configure the Google OAuth web client and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (secret), and `GOOGLE_REDIRECT_URI`.
5. Configure edge-level rate limiting and test cross-account access before public launch.

Do not put secrets in Git, Android resources, or chat. Do not commit API keys, OAuth client secrets, encryption keys, or user passcodes.

## Per-user provider key management

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /v1/providers/keys | Save or replace the signed-in user's key |
| DELETE | /v1/providers/keys/openai | Delete only the signed-in user's OpenAI key |
| DELETE | /v1/providers/keys/gemini | Delete only the signed-in user's Gemini key |
| DELETE | /v1/providers/keys/groq | Delete only the signed-in user's Groq key |

The save request accepts JSON with provider and apiKey and requires a valid bearer session. The account ID is taken from the verified session; any client-supplied user ID is ignored. The Worker encrypts the key before writing it to D1 and returns only a configured flag. The API never returns stored keys or ciphertext.

## Android client status
- Android includes email/password sign-in, Boss Passcode sign-in, dashboard, and provider-key settings. The Create account action opens the MY AGENTS website, where email/password and Google registration are provided.
- Session bearer tokens are encrypted at rest with an AES-GCM key held by Android Keystore.
- The app sends requests only over HTTPS and does not contain provider credentials.
- Boss Passcode login is connected in the Android UI. The app sends the code to the Worker and stores the returned session token in Android Keystore-backed storage.
- Configure the Worker base URL at Android build time with Gradle property `API_BASE_URL`, for example: `./gradlew assembleDebug -PAPI_BASE_URL=https://your-worker.your-subdomain.workers.dev`.
- The default URL is a deliberate placeholder until the Worker is deployed.

## Important status
The website portal, email/password registration, Google OAuth routes, Boss Passcode generation, unique database constraint, and passcode-login API have been committed to GitHub. D1 has not been created/bound/migrated, Google OAuth credentials have not been configured, the Worker has not been deployed, and no build or runtime test has been run. Do not treat the service as ready for real accounts until those steps and security tests are complete.

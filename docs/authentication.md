# MY AGENTS authentication

## Endpoints

All endpoints are served by the Cloudflare Worker.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /v1/auth/register | Create a normal user account |
| POST | /v1/auth/bootstrap-boss | Create the one-time Boss account |
| POST | /v1/auth/login | Start a session |
| GET | /v1/auth/me | Return the current session's user |
| POST | /v1/auth/logout | Revoke the current session |
| GET | /v1/providers/status | Return only the signed-in user's provider-key configured flags |

Registration and Boss bootstrap accept JSON with email and password. Passwords must be 12–128 characters. Boss bootstrap additionally accepts setupCode. The Boss setup code is a Cloudflare Worker secret named BOSS_SETUP_CODE; it is not stored in the repository.

Successful register, bootstrap, and login responses return a bearer token once, plus an expiry timestamp and safe user profile. Android must store the bearer token using platform-backed encrypted storage and send it as Authorization: Bearer <token>. Never log or display the token.

## Password and session design
- PBKDF2-HMAC-SHA-256 with a fresh 16-byte salt and 310,000 iterations.
- Random 256-bit opaque session tokens; only SHA-256 token hashes are stored.
- Sessions expire after 30 days and are deleted on logout.
- Repeated failed logins are throttled per normalized email and Cloudflare client IP.

## First Boss setup
1. Generate a high-entropy setup code offline.
2. Configure it as a Worker secret named BOSS_SETUP_CODE.
3. Call POST /v1/auth/bootstrap-boss once from the intended owner device.
4. Store the returned session token securely in Android.
5. Remove the bootstrap secret after the Boss account is initialized.

Do not share the setup code or password in chat. Do not add a default password to source code.

## Deployment prerequisites
- Create a Cloudflare D1 database and bind it as DB in backend/wrangler.toml.
- Set the BOSS_SETUP_CODE secret.
- Apply migrations from backend/migrations in order.
- Set USER_KEYS_ENCRYPTION_KEY as a separate Worker secret before enabling provider-key save endpoints.
- Configure edge-level rate limiting and test cross-account access before a public launch.

## Important status
The code and migration are committed, but D1 has not been created or bound, migrations have not been applied, and the Worker has not been deployed or runtime-tested.

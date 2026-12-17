# Per-user AI provider credentials

## User experience
Each signed-in account has its own Provider Keys screen. The user can add or replace an OpenAI, Gemini, Groq, or DeepSeek key, see whether each provider is configured, and delete a saved key. The screen never displays a saved key again; it only displays a configured/not-configured state.

## Request flow
1. The Android app sends the key over HTTPS to an authenticated API endpoint.
2. The Worker validates the session and derives the account ID from that session. It must ignore any client-supplied owner ID.
3. The Worker encrypts the key with AES-256-GCM and stores only ciphertext, IV, provider, account ID, and key version in D1.
4. When a task is approved and an agent needs a provider, the Worker loads only the current account's row, decrypts it in memory, and sends the request to that provider.
5. The Worker never sends the stored key back to Android and never writes it to logs.

## Encryption
- Algorithm: AES-256-GCM.
- IV: fresh cryptographically random 96-bit value for every encryption.
- Additional authenticated data: my-agents:user-provider-key:v1:<userId>:<provider>.
- Master encryption secret: USER_KEYS_ENCRYPTION_KEY, configured as a Cloudflare Worker secret, base64-encoded from 32 random bytes.
- The database stores Base64 ciphertext and IV, plus a key version for future rotation.

## Isolation
The database primary key is (user_id, provider). All credential queries must include the authenticated user ID. A key stored by one account must never be available to another account, even if a client tampers with request data.

## Rollout order
1. Implement and test authentication and sessions.
2. Create and bind the D1 database; apply the migration.
3. Add authenticated key-management endpoints.
4. Build the Android Provider Keys screen.
5. Add provider routing that uses only the authenticated account's key.
6. Test cross-account isolation, invalid sessions, replacement, deletion, and provider failures before deployment.

## Important
The schema and encryption helper are committed, but key-management routes, the D1 binding, UI, tests, and deployment are not yet complete. Do not add real provider credentials until the authenticated storage flow is available.

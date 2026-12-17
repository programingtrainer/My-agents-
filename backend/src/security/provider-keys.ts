const encoder = new TextEncoder();
const AAD_PREFIX = "my-agents:user-provider-key:v1";

export type ProviderId = "openai" | "gemini" | "groq" | "deepseek" | "github" | "cloudflare" | "huggingface" | "telegram" | "discord" | "slack" | "notion" | "supabase" | "firebase" | "tavily" | "resend";

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function getEncryptionKey(secret: string): Promise<CryptoKey> {
  const raw = decodeBase64(secret);
  if (raw.length !== 32) {
    throw new Error("USER_KEYS_ENCRYPTION_KEY must decode to exactly 32 bytes");
  }
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/**
 * Encrypts one user's provider key. The user ID and provider are authenticated
 * as additional data, preventing ciphertext from being moved between accounts.
 */
export async function encryptProviderKey(
  apiKey: string,
  userId: string,
  provider: ProviderId,
  encryptionSecret: string
): Promise<{ ciphertext: string; iv: string; keyVersion: 1 }> {
  const normalizedKey = apiKey.trim();
  if (!normalizedKey || normalizedKey.length > 4096) {
    throw new Error("Invalid provider key length");
  }

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getEncryptionKey(encryptionSecret);
  const additionalData = encoder.encode(`${AAD_PREFIX}:${userId}:${provider}`);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 },
    key,
    encoder.encode(normalizedKey)
  );

  return {
    ciphertext: encodeBase64(new Uint8Array(encrypted)),
    iv: encodeBase64(iv),
    keyVersion: 1
  };
}

/** Decrypt only after the caller has authenticated and authorized this user. */
export async function decryptProviderKey(
  ciphertext: string,
  ivBase64: string,
  userId: string,
  provider: ProviderId,
  encryptionSecret: string
): Promise<string> {
  const key = await getEncryptionKey(encryptionSecret);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decodeBase64(ivBase64),
      additionalData: encoder.encode(`${AAD_PREFIX}:${userId}:${provider}`),
      tagLength: 128
    },
    key,
    decodeBase64(ciphertext)
  );
  return new TextDecoder().decode(plaintext);
}
